import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { MessagingModule } from '../messaging/messaging.module';
import { RequisitionPurposeService } from './requisition-purpose.service';
import { RequisitionActivityService } from './requisition-activity.service';
import { RequisitionSetupService } from './requisition-setup.service';
import { RequisitionStorageService } from './requisition-storage.service';
import { RequisitionNumberService } from './requisition-number.service';
import { RequisitionApprovalService } from './requisition-approval.service';
import { RequisitionNotifyService } from './requisition-notify.service';
import { RequisitionPayoutService } from './requisition-payout.service';
import { RequisitionActionTokenService } from './requisition-action-token.service';
import { RequisitionNudgeService } from './requisition-nudge.service';
import { RequisitionDashboardService } from './requisition-dashboard.service';
import { RequisitionService } from './requisition.service';
import { RequisitionsController } from './controllers/requisitions.controller';
import { RequisitionPurposesController } from './controllers/requisition-purposes.controller';
import { RequisitionSetupController } from './controllers/requisition-setup.controller';
import { RequisitionDashboardController } from './controllers/requisition-dashboard.controller';

/**
 * Requisitions Module
 *
 * Manages staff requisitions and reimbursements:
 * - Submission drafts and approvals
 * - Multi-line items with purposes and schemes
 * - File attachments
 * - CEO/finance approval workflow
 * - Payout recording
 * - Activity/audit trail
 * - Email notifications
 */
@Module({
  imports: [PrismaModule, MessagingModule],
  controllers: [
    RequisitionsController,
    RequisitionPurposesController,
    RequisitionSetupController,
    RequisitionDashboardController,
  ],
  providers: [
    RequisitionService,
    RequisitionPurposeService,
    RequisitionActivityService,
    RequisitionSetupService,
    RequisitionStorageService,
    RequisitionNumberService,
    RequisitionApprovalService,
    RequisitionNotifyService,
    RequisitionPayoutService,
    RequisitionActionTokenService,
    RequisitionNudgeService,
    RequisitionDashboardService,
  ],
  exports: [
    RequisitionService,
    RequisitionPurposeService,
    RequisitionActivityService,
    RequisitionSetupService,
    RequisitionStorageService,
    RequisitionNumberService,
    RequisitionApprovalService,
    RequisitionNotifyService,
    RequisitionPayoutService,
    RequisitionActionTokenService,
    RequisitionNudgeService,
    RequisitionDashboardService,
  ],
})
export class RequisitionsModule {}
