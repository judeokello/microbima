import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  HttpStatus,
  HttpCode,
  Req,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { Request } from 'express';
import { PolicyService } from '../../services/policy.service';
import {
  GetCustomersWithoutPoliciesResponseDto,
  GetRecoveryCustomersResponseDto,
  CustomerWithoutPolicyDto,
  CreatePolicyFromRecoveryRequestDto,
  GetMemberNumberReconciliationResponseDto,
  ReconcilePolicyMemberNumbersRequestDto,
} from '../../dto/recovery/recovery.dto';
import { CorrelationId } from '../../decorators/correlation-id.decorator';
import { hasGlobalCustomerAccess } from '../../utils/roles.util';

/**
 * Internal Recovery Controller
 *
 * Handles recovery flow for customers whose policy creation failed.
 * Used when M-Pesa payments exist but no policy record was created.
 * List/create are scoped: registration_admin and customer_care see all; agents see only customers they registered.
 */
@ApiTags('Internal - Recovery')
@ApiBearerAuth()
@Controller('internal/recovery')
export class RecoveryController {
  constructor(private readonly policyService: PolicyService) {}

  private recoveryScope(req: Request): {
    userId: string;
    userRoles: string[];
    createdByFilter?: string;
  } {
    const userId = req.user?.id ?? 'system';
    const userRoles = req.user?.roles ?? [];
    const createdByFilter = hasGlobalCustomerAccess(userRoles) ? undefined : userId;
    return { userId, userRoles, createdByFilter };
  }

  private mapRecoveryCustomer(c: {
    id: string;
    fullName: string;
    idNumber: string;
    packageId: number;
    packageName: string;
    payments: Array<{
      id: string;
      transactionReference: string;
      paidIn: number;
      completionTime: Date;
      accountNumber: string | null;
    }>;
    earliestPaymentDate: Date | null;
    registeredAt: Date;
    registeredByDisplayName: string | null;
  }): CustomerWithoutPolicyDto {
    return {
      id: c.id,
      fullName: c.fullName,
      idNumber: c.idNumber,
      packageId: c.packageId,
      packageName: c.packageName,
      payments: c.payments.map((p) => ({
        id: p.id,
        transactionReference: p.transactionReference,
        paidIn: p.paidIn,
        completionTime: p.completionTime.toISOString(),
        accountNumber: p.accountNumber,
      })),
      earliestPaymentDate: c.earliestPaymentDate
        ? c.earliestPaymentDate.toISOString()
        : '',
      registeredAt: c.registeredAt.toISOString(),
      registeredByDisplayName: c.registeredByDisplayName,
    };
  }

  @Get('customers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get recovery candidates (with and without M-Pesa payments) in one call',
    description:
      'Customers with a package and no policy, split by matching M-Pesa report items. Agents see only their registrations; registration_admin and customer_care see all.',
  })
  @ApiResponse({ status: 200, description: 'Recovery candidate lists' })
  async getRecoveryCustomers(
    @CorrelationId() correlationId: string,
    @Req() req: Request
  ): Promise<GetRecoveryCustomersResponseDto> {
    const { createdByFilter } = this.recoveryScope(req);
    const { withPayments, withoutPayments } =
      await this.policyService.getRecoveryCustomers(correlationId, createdByFilter);
    return {
      withPayments: withPayments.map((c) => this.mapRecoveryCustomer(c)),
      withoutPayments: withoutPayments.map((c) => this.mapRecoveryCustomer(c)),
    };
  }

  @Get('customers-without-policies')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get customers without policies who have M-Pesa payments',
    description:
      'Legacy single-list endpoint; prefer GET /internal/recovery/customers. Same scope rules.',
  })
  @ApiResponse({ status: 200, description: 'List of customers with payments' })
  async getCustomersWithoutPolicies(
    @CorrelationId() correlationId: string,
    @Req() req: Request
  ): Promise<GetCustomersWithoutPoliciesResponseDto> {
    const { createdByFilter } = this.recoveryScope(req);
    const customers =
      await this.policyService.getCustomersWithoutPoliciesWithPayments(
        correlationId,
        createdByFilter
      );
    return {
      customers: customers.map((c) => this.mapRecoveryCustomer(c)),
    };
  }

  @Get('customers-without-policy-no-payments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get customers with no policy and no M-Pesa payments',
    description:
      'Legacy single-list endpoint; prefer GET /internal/recovery/customers. Same scope rules.',
  })
  @ApiResponse({ status: 200, description: 'List of customers with no payments' })
  async getCustomersWithoutPolicyNoPayments(
    @CorrelationId() correlationId: string,
    @Req() req: Request
  ): Promise<GetCustomersWithoutPoliciesResponseDto> {
    const { createdByFilter } = this.recoveryScope(req);
    const customers =
      await this.policyService.getCustomersWithoutPolicyAndWithoutPayments(
        correlationId,
        createdByFilter
      );
    return {
      customers: customers.map((c) => this.mapRecoveryCustomer(c)),
    };
  }

  @Post('create-policy')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create policy from recovery',
    description:
      'Creates policy, policy_payments from M-Pesa items, and activates the policy. For customers whose policy creation failed.',
  })
  @ApiResponse({ status: 201, description: 'Policy created and activated' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 403, description: 'Not allowed to recover this customer' })
  @ApiResponse({ status: 404, description: 'Customer or package not found' })
  async createPolicyFromRecovery(
    @Body() body: CreatePolicyFromRecoveryRequestDto,
    @CorrelationId() correlationId: string,
    @Req() req: Request
  ) {
    const { userId, userRoles } = this.recoveryScope(req);
    await this.policyService.assertRecoveryAccessToCustomer(
      body.customerId,
      userId,
      userRoles,
      correlationId
    );
    const policy = await this.policyService.createPolicyFromRecovery(
      {
        customerId: body.customerId,
        packageId: body.packageId,
        packagePlanId: body.packagePlanId,
        premium: body.premium,
        annualPremium: body.annualPremium,
        frequency: body.frequency,
        customDays: body.customDays,
      },
      correlationId
    );
    return {
      status: HttpStatus.CREATED,
      correlationId,
      message: 'Policy created and activated successfully',
      policy: {
        id: policy.id,
        policyNumber: policy.policyNumber,
        status: policy.status,
        productName: policy.productName,
        premium: Number(policy.premium),
        startDate: policy.startDate?.toISOString() ?? '',
        endDate: policy.endDate?.toISOString() ?? '',
        paymentAcNumber: policy.paymentAcNumber,
      },
    };
  }

  @Post('create-policy-no-payments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create policy only (no payments, no activation)',
    description:
      'Creates policy record with PENDING_ACTIVATION; policyNumber, startDate, endDate null. For customers with no policy and no M-Pesa payments. Activation (and member records) happen when first payment is received.',
  })
  @ApiResponse({ status: 201, description: 'Policy created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 403, description: 'Not allowed to recover this customer' })
  @ApiResponse({ status: 404, description: 'Customer or package not found' })
  async createPolicyWithoutPayments(
    @Body() body: CreatePolicyFromRecoveryRequestDto,
    @CorrelationId() correlationId: string,
    @Req() req: Request
  ) {
    const { userId, userRoles } = this.recoveryScope(req);
    await this.policyService.assertRecoveryAccessToCustomer(
      body.customerId,
      userId,
      userRoles,
      correlationId
    );
    const policy = await this.policyService.createPolicyWithoutPayments(
      {
        customerId: body.customerId,
        packageId: body.packageId,
        packagePlanId: body.packagePlanId,
        premium: body.premium,
        annualPremium: body.annualPremium,
        frequency: body.frequency,
        customDays: body.customDays,
      },
      correlationId
    );
    return {
      status: HttpStatus.CREATED,
      correlationId,
      message: 'Policy created (pending activation on first payment)',
      policy: {
        id: policy.id,
        policyNumber: policy.policyNumber,
        status: policy.status,
        productName: policy.productName,
        premium: Number(policy.premium),
        startDate: policy.startDate?.toISOString() ?? '',
        endDate: policy.endDate?.toISOString() ?? '',
        paymentAcNumber: policy.paymentAcNumber,
      },
    };
  }

  @Get('member-number-reconciliation')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get member number reconciliation list',
    description:
      'Returns first 140 customers (by createdAt) with their policies. Each row is one policy or one customer without policy (policy number N/A). For temporary reconciliation of member numbers on cards vs DB.',
  })
  @ApiResponse({ status: 200, description: 'List of rows for reconciliation' })
  async getMemberNumberReconciliation(
    @CorrelationId() correlationId: string
  ): Promise<GetMemberNumberReconciliationResponseDto> {
    const rows = await this.policyService.getMemberNumberReconciliationList(correlationId);
    return { rows };
  }

  @Patch('member-number-reconciliation/:policyId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reconcile policy member numbers',
    description:
      'Updates policy number and regenerates principal + dependant member numbers using package format (spouses 01, 02, then others). Policy number must be unique and max 15 characters.',
  })
  @ApiResponse({ status: 200, description: 'Reconciliation completed' })
  @ApiResponse({ status: 400, description: 'Validation error (e.g. policy number too long)' })
  @ApiResponse({ status: 404, description: 'Policy not found' })
  @ApiResponse({ status: 409, description: 'Policy number already in use' })
  async reconcilePolicyMemberNumbers(
    @Param('policyId') policyId: string,
    @Body() body: ReconcilePolicyMemberNumbersRequestDto,
    @CorrelationId() correlationId: string
  ): Promise<{ status: number; correlationId: string; message: string }> {
    await this.policyService.reconcilePolicyMemberNumbers(
      policyId,
      body.policyNumber,
      correlationId
    );
    return {
      status: HttpStatus.OK,
      correlationId,
      message: 'Member numbers reconciled successfully',
    };
  }
}
