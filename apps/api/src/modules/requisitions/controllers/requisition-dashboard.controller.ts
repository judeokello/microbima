import {
  Controller,
  Get,
  Query,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiQuery } from '@nestjs/swagger';
import {
  RequisitionDashboardService,
  StaffDashboard,
  CompanyDashboard,
} from '../requisition-dashboard.service';
import { RequisitionSetupService } from '../requisition-setup.service';
import { User } from '../../../decorators/user.decorator';
import { AuthenticatedUser } from '../../../types/express';

/**
 * Dashboard controller for requisitions (US7).
 *
 * - Staff: Personal dashboard (own submissions)
 * - Company: CEO/finance/stand-in + root (setup_admin) read-only
 * Auth: SupabaseAuthMiddleware on /internal/*
 */
@ApiTags('Internal - Requisition Dashboard')
@ApiBearerAuth()
@Controller('internal/requisition-dashboard')
export class RequisitionDashboardController {
  constructor(
    private readonly dashboardService: RequisitionDashboardService,
    private readonly setupService: RequisitionSetupService,
  ) {}

  /**
   * Get dashboard based on scope
   *
   * ?scope=staff - Personal figures (own submissions)
   * ?scope=company - Company-wide (CEO/finance/stand-in/root only)
   */
  @Get()
  @ApiOperation({ summary: 'Get requisitions dashboard' })
  @ApiQuery({ name: 'scope', enum: ['staff', 'company'], required: false })
  async getDashboard(
    @Query('scope') scope: 'staff' | 'company' = 'staff',
    @User() user: AuthenticatedUser,
  ): Promise<StaffDashboard | CompanyDashboard> {
    const userId = user.id;
    const roles = user.roles ?? [];

    if (scope === 'staff') {
      const hasRequisitionRole = roles.includes('requisition');
      if (!hasRequisitionRole) {
        throw new ForbiddenException('Requisition role required for staff dashboard');
      }

      return this.dashboardService.getStaffDashboard(userId);
    }

    const isCeo = roles.includes('ceo');
    const isFinance = roles.includes('finance');
    const isRoot = roles.includes('setup_admin');
    const isStandIn = await this.setupService.isFinanceStandIn(userId);

    if (!isCeo && !isFinance && !isStandIn && !isRoot) {
      throw new ForbiddenException(
        'Company dashboard limited to CEO/finance/stand-in/root',
      );
    }

    // Single-tenant company view: all submissions
    return this.dashboardService.getCompanyDashboard();
  }
}
