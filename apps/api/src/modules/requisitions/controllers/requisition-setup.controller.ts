import {
  Controller,
  Get,
  Put,
  Body,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { RequisitionSetupService, UpdateSetupDto } from '../requisition-setup.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { CorrelationId } from '../../../decorators/correlation-id.decorator';
import { User } from '../../../decorators/user.decorator';
import { AuthenticatedUser } from '../../../types/express';
import { RequisitionApprovalSetup, RequisitionActivityEvent } from '@prisma/client';

/**
 * Controller for requisition approval setup
 *
 * US5: Finance and stand-in can manage CEO unavailability and approver setup
 * Auth: SupabaseAuthMiddleware on /internal/*
 */
@ApiTags('Internal - Requisition Setup')
@ApiBearerAuth()
@Controller('internal/requisition-setup')
export class RequisitionSetupController {
  constructor(
    private readonly setupService: RequisitionSetupService,
    private readonly activityService: RequisitionActivityService,
  ) {}

  /**
   * Module access context for the signed-in user.
   * Stand-in / nominated approvers may open the module without the requisition role.
   * Creating still requires the requisition role (FR-001).
   */
  @Get('access-context')
  @ApiOperation({ summary: 'Requisition module access flags for current user' })
  async getAccessContext(@User() user: AuthenticatedUser) {
    const roles = user.roles ?? [];
    const userId = user.id;

    const isRequisition = roles.includes('requisition');
    const isCeo = roles.includes('ceo');
    const isFinance = roles.includes('finance');
    const isRoot = roles.includes('setup_admin');
    const isFinanceStandIn = await this.setupService.isFinanceStandIn(userId);
    const isCeoOwnApprover = await this.setupService.isCeoOwnApprover(userId);
    const isFinanceOwnApprover = await this.setupService.isFinanceOwnApprover(userId);

    const canAccessModule =
      isRequisition ||
      isCeo ||
      isFinance ||
      isRoot ||
      isFinanceStandIn ||
      isCeoOwnApprover ||
      isFinanceOwnApprover;

    // Staff need this for named-first-approver UI; do not expose full setup
    const ceoUnavailable = canAccessModule
      ? await this.setupService.isCeoUnavailable()
      : false;

    return {
      status: HttpStatus.OK,
      message: 'Access context retrieved',
      data: {
        canAccessModule,
        canCreate: isRequisition,
        isFinanceStandIn,
        isCeoOwnApprover,
        isFinanceOwnApprover,
        canViewCompanyDashboard: isCeo || isFinance || isFinanceStandIn || isRoot,
        canEditFullSetup: isFinance,
        canEditCeoUnavailable: isFinance || isFinanceStandIn,
        canOpenSetup: isFinance || isCeo || isFinanceStandIn,
        ceoUnavailable,
      },
    };
  }

  /**
   * Staff candidates for setup / named-approver dropdowns (display name + userId).
   * Access: finance, CEO, stand-in, or requisition (for CEO-unavailable picker).
   */
  @Get('candidates')
  @ApiOperation({ summary: 'List approver candidates for setup pickers' })
  async listCandidates(@User() user: AuthenticatedUser) {
    const roles = user.roles ?? [];
    const userId = user.id;
    const isFinance = roles.includes('finance');
    const isCeo = roles.includes('ceo');
    const isRequisition = roles.includes('requisition');
    const isStandIn = await this.setupService.isFinanceStandIn(userId);

    if (!isFinance && !isCeo && !isStandIn && !isRequisition) {
      throw new ForbiddenException('Not allowed to list approver candidates');
    }

    const data = await this.setupService.listApproverCandidates();
    return {
      status: HttpStatus.OK,
      message: 'Approver candidates retrieved',
      data,
    };
  }

  /**
   * Get current approval setup
   *
   * Access: Finance, CEO, or stand-in
   * Setup-change activity: finance / CEO / root (setup_admin) only (FR-026)
   */
  @Get()
  @ApiOperation({ summary: 'Get approval setup' })
  async getSetup(
    @User() user: AuthenticatedUser,
  ): Promise<
    RequisitionApprovalSetup & { setupActivity?: RequisitionActivityEvent[] }
  > {
    const roles = user.roles ?? [];
    const userId = user.id;

    const isFinance = roles.includes('finance');
    const isCeo = roles.includes('ceo');
    const isStandIn = await this.setupService.isFinanceStandIn(userId);

    if (!isFinance && !isCeo && !isStandIn) {
      throw new ForbiddenException('Only finance, CEO, or stand-in can view approval setup');
    }

    const setup = await this.setupService.getSetup();
    const canViewSetupActivity =
      isFinance || isCeo || roles.includes('setup_admin');

    if (!canViewSetupActivity) {
      return setup;
    }

    const setupActivity = await this.activityService.getSetupActivity();
    return { ...setup, setupActivity };
  }

  /**
   * Update approval setup
   *
   * Access:
   * - Finance: Can update all fields
   * - Stand-in: Can only update CEO unavailability fields
   */
  @Put()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update approval setup' })
  async updateSetup(
    @Body() updateDto: UpdateSetupDto,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ): Promise<RequisitionApprovalSetup> {
    const userId = user.id;
    const roles = user.roles ?? [];

    const isFinance = roles.includes('finance');
    const isStandIn = await this.setupService.isFinanceStandIn(userId);

    if (!isFinance && !isStandIn) {
      throw new ForbiddenException('Only finance or stand-in can update approval setup');
    }

    if (isStandIn && !isFinance) {
      const allowedFields = ['ceoUnavailable', 'ceoUnavailableFrom', 'ceoUnavailableTo'];
      const providedFields = Object.keys(updateDto);

      const hasDisallowedFields = providedFields.some((field) => !allowedFields.includes(field));

      if (hasDisallowedFields) {
        throw new ForbiddenException(
          'Stand-in can only update CEO unavailability (flag and date range)',
        );
      }
    }

    return this.setupService.updateSetup(updateDto, userId, correlationId ?? 'unknown');
  }
}
