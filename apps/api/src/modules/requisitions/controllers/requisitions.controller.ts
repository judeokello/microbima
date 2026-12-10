import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  UseInterceptors,
  UploadedFile,
  ParseUUIDPipe,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags, ApiOperation, ApiResponse, ApiConsumes } from '@nestjs/swagger';
import { User } from '../../../decorators/user.decorator';
import { CorrelationId } from '../../../decorators/correlation-id.decorator';
import { AuthenticatedUser } from '../../../types/express';
import { RequisitionService } from '../requisition.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { RequisitionStorageService } from '../requisition-storage.service';
import { RequisitionApprovalService } from '../requisition-approval.service';
import { RequisitionNotifyService } from '../requisition-notify.service';
import { RequisitionPayoutService } from '../requisition-payout.service';
import { RequisitionNudgeService } from '../requisition-nudge.service';
import { RequisitionSetupService } from '../requisition-setup.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { ValidationException } from '../../../exceptions/validation.exception';
import { ErrorCodes } from '../../../enums/error-codes.enum';
import {
  CreateDraftRequestDto,
  UpdateSubmissionRequestDto,
  SubmitRequestDto,
  ConfirmDecisionsRequestDto,
  ListRequisitionsQueryDto,
  SubmissionSummaryDto,
  SubmissionDetailDto,
  PaginationMetaDto,
  FileMetaDto,
} from '../../../dto/requisitions/requisition.dto';
import { SubmissionStatus } from '@prisma/client';

/**
 * Requisitions Controller
 *
 * User Story 1: Draft CRUD, submit, withdraw, files
 *
 * Endpoints:
 * - POST   /requisitions              - Create draft
 * - GET    /requisitions              - List submissions (scoped by role)
 * - GET    /requisitions/:id          - Get submission detail
 * - PATCH  /requisitions/:id          - Edit draft
 * - DELETE /requisitions/:id          - Delete draft
 * - POST   /requisitions/:id/submit   - Submit draft
 * - POST   /requisitions/:id/withdraw - Withdraw before first decision
 * - POST   /requisitions/:id/files    - Upload file
 * - POST   /requisitions/:id/files/:fileId/download-url - Get signed download URL
 * - DELETE /requisitions/:id/files/:fileId              - Remove file (draft only)
 */
@ApiTags('Internal - Requisitions')
@ApiBearerAuth()
@Controller('internal/requisitions')
export class RequisitionsController {
  private readonly logger = new Logger(RequisitionsController.name);

  constructor(
    private readonly requisitionService: RequisitionService,
    private readonly activityService: RequisitionActivityService,
    private readonly storageService: RequisitionStorageService,
    private readonly approvalService: RequisitionApprovalService,
    private readonly notifyService: RequisitionNotifyService,
    private readonly payoutService: RequisitionPayoutService,
    private readonly nudgeService: RequisitionNudgeService,
    private readonly setupService: RequisitionSetupService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Create a draft requisition or reimbursement
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create draft (requires requisition role)' })
  @ApiResponse({ status: 201, description: 'Draft created' })
  async createDraft(
    @Body() body: CreateDraftRequestDto,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    // Check requisition role (FR-001)
    const hasRequisitionRole = user.roles?.includes('requisition') || false;

    const draft = await this.requisitionService.createDraft(
      body,
      user.id,
      correlationId ?? 'unknown',
      hasRequisitionRole,
    );

    return {
      status: HttpStatus.CREATED,
      correlationId: correlationId ?? 'unknown',
      message: 'Draft created successfully',
      data: draft,
    };
  }

  /**
   * List submissions (scoped by role)
   * - Staff: own submissions only
   * - CEO/finance/stand-in: company-wide
   * - Root: company-wide read-only
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List submissions (scoped by role)' })
  @ApiResponse({ status: 200, description: 'Submissions list' })
  async listSubmissions(
    @Query() query: ListRequisitionsQueryDto,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 15, 15); // Max 15 per FR-019
    const skip = (page - 1) * pageSize;

    // Determine scope based on roles / setup nominations
    const isCeo = !!user.roles?.includes('ceo');
    const isFinance = !!user.roles?.includes('finance');
    const isRoot = !!user.roles?.includes('setup_admin');
    const isFinanceStandIn = await this.setupService.isFinanceStandIn(user.id);
    const isCeoOwnApprover = await this.setupService.isCeoOwnApprover(user.id);
    const isFinanceOwnApprover = await this.setupService.isFinanceOwnApprover(user.id);

    const canViewCompanyWide =
      isCeo ||
      isFinance ||
      isFinanceStandIn ||
      isRoot ||
      isCeoOwnApprover ||
      isFinanceOwnApprover;

    const where: any = {};

    // FR-019: Scope by author unless company-wide viewer
    if (!canViewCompanyWide || query.list === 'mine') {
      where.authorUserId = user.id;
    }

    // Apply filters
    if (query.authorUserId && canViewCompanyWide && query.list !== 'mine') {
      where.authorUserId = query.authorUserId;
    }

    if (query.submittedFrom || query.submittedTo) {
      where.submittedAt = {};
      if (query.submittedFrom) {
        where.submittedAt.gte = query.submittedFrom;
      }
      if (query.submittedTo) {
        where.submittedAt.lte = query.submittedTo;
      }
    }

    // List filter (waiting_first, approved, etc.)
    if (query.list && query.list !== 'all' && query.list !== 'mine') {
      switch (query.list) {
        case 'waiting_first':
          where.status = SubmissionStatus.PENDING_FIRST_APPROVAL;
          break;
        case 'waiting_finance':
          where.status = SubmissionStatus.PENDING_FINANCE;
          break;
        case 'ready_to_pay':
          where.status = SubmissionStatus.READY_TO_PAY;
          break;
        // approved and declined require line-level filtering (TODO: implement in service)
      }
    }

    // Scheme and purpose filters (via line joins)
    if (query.schemeId) {
      where.lines = {
        some: {
          schemeId: query.schemeId,
        },
      };
    }

    if (query.purposeId) {
      where.lines = {
        some: {
          purposeId: query.purposeId,
        },
      };
    }

    // Fetch submissions
    const [submissions, total] = await Promise.all([
      this.prisma.requisitionSubmission.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          lines: {
            select: {
              amountKes: true,
            },
          },
        },
      }),
      this.prisma.requisitionSubmission.count({ where }),
    ]);

    const [ceoUserId, financeUserId, setup] = await Promise.all([
      this.setupService.getCeoUserId(),
      this.setupService.getFinanceUserId(),
      this.setupService.getSetup(),
    ]);

    const data: SubmissionSummaryDto[] = submissions.map((sub) => {
      let viewerCanApprove = false;

      if (sub.status === SubmissionStatus.PENDING_FIRST_APPROVAL) {
        let firstApproverId = sub.namedFirstApproverUserId;
        if (!firstApproverId) {
          if (ceoUserId && sub.authorUserId === ceoUserId) {
            firstApproverId = setup.ceoOwnFirstApproverUserId;
          } else {
            firstApproverId = ceoUserId;
          }
        }
        viewerCanApprove = !!firstApproverId && firstApproverId === user.id;
      } else if (sub.status === SubmissionStatus.PENDING_FINANCE) {
        if (financeUserId && sub.authorUserId === financeUserId) {
          viewerCanApprove =
            !!setup.financeOwnSecondApproverUserId &&
            setup.financeOwnSecondApproverUserId === user.id;
        } else {
          viewerCanApprove =
            (!!financeUserId && financeUserId === user.id) || isFinanceStandIn;
        }
      }

      return {
        id: sub.id,
        shortNumber: sub.shortNumber ?? undefined,
        type: sub.type,
        status: sub.status,
        authorUserId: sub.authorUserId,
        submittedAt: sub.submittedAt ?? undefined,
        totalAmountKes: sub.lines.reduce((sum, line) => sum + line.amountKes, 0),
        hasInactiveScheme: sub.schemeInactiveAny ?? false,
        viewerCanApprove,
      };
    });

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Submissions retrieved successfully',
      data,
      meta: {
        page,
        pageSize,
        total,
      },
    };
  }

  /**
   * Get submission detail (with RBAC)
   */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get submission detail (RBAC)' })
  @ApiResponse({ status: 200, description: 'Submission detail' })
  async getSubmission(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id },
      include: {
        lines: {
          include: {
            purpose: true,
            scheme: true,
          },
          orderBy: { sortOrder: 'asc' },
        },
        files: true,
        payout: true,
      },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    // RBAC: Check if user can view
    const canView = await this.canViewSubmission(submission, user);
    if (!canView) {
      throw ValidationException.forField(
        'submission',
        'You do not have permission to view this submission',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Get activity log; setup-change rows only for finance/CEO/root (FR-026)
    const rawActivity = await this.activityService.getSubmissionActivity(id);
    const canViewSetupActivity =
      !!user.roles?.includes('finance') ||
      !!user.roles?.includes('ceo') ||
      !!user.roles?.includes('setup_admin');
    const activity = this.activityService.filterActivityForViewer(
      rawActivity,
      canViewSetupActivity,
    );

    const authorDisplayName =
      (await this.setupService.resolveUserLabel(submission.authorUserId)) ?? undefined;

    let pendingApproverUserId: string | undefined;
    let pendingApproverDisplayName: string | undefined;
    let viewerCanApprove = false;
    let viewerApprovalStage: 'FIRST' | 'FINANCE' | undefined;

    if (submission.status === SubmissionStatus.PENDING_FIRST_APPROVAL) {
      const firstApproverId = await this.setupService.getEffectiveFirstApprover({
        namedFirstApproverUserId: submission.namedFirstApproverUserId,
        authorUserId: submission.authorUserId,
      });
      pendingApproverUserId = firstApproverId ?? undefined;
      pendingApproverDisplayName =
        (await this.setupService.resolveUserLabel(firstApproverId)) ?? undefined;
      if (firstApproverId && firstApproverId === user.id) {
        viewerCanApprove = true;
        viewerApprovalStage = 'FIRST';
      }
    } else if (submission.status === SubmissionStatus.PENDING_FINANCE) {
      const financeApproverId = await this.setupService.getEffectiveFinanceApprover({
        authorUserId: submission.authorUserId,
      });
      const isStandIn = await this.setupService.isFinanceStandIn(user.id);
      pendingApproverUserId = financeApproverId ?? undefined;
      pendingApproverDisplayName =
        (await this.setupService.resolveUserLabel(financeApproverId)) ?? undefined;
      if ((financeApproverId && financeApproverId === user.id) || isStandIn) {
        viewerCanApprove = true;
        viewerApprovalStage = 'FINANCE';
      }
    }

    const data: SubmissionDetailDto = {
      id: submission.id,
      shortNumber: submission.shortNumber ?? undefined,
      type: submission.type,
      status: submission.status,
      authorUserId: submission.authorUserId,
      authorDisplayName,
      submittedAt: submission.submittedAt ?? undefined,
      totalAmountKes: submission.lines.reduce((sum, line) => sum + line.amountKes, 0),
      hasInactiveScheme: submission.schemeInactiveAny ?? false,
      neededByDate: submission.neededByDate ?? undefined,
      namedFirstApproverUserId: submission.namedFirstApproverUserId ?? undefined,
      pendingApproverUserId,
      pendingApproverDisplayName,
      viewerCanApprove,
      viewerApprovalStage,
      lines: submission.lines,
      files: submission.files.map((file) => ({
        id: file.id,
        originalFileName: file.originalFileName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        storagePath: file.storagePath,
      })),
      payout: submission.payout ?? undefined,
      timestamps: {
        submittedAt: submission.submittedAt ?? undefined,
        firstApprovalCompletedAt: submission.firstApprovalCompletedAt ?? undefined,
        financeApprovalCompletedAt: submission.financeApprovalCompletedAt ?? undefined,
        paidAt: submission.paidAt ?? undefined,
      },
      activity,
    };

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Submission retrieved successfully',
      data,
    };
  }

  /**
   * Edit draft
   */
  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Edit draft or editable lines' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async updateSubmission(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateSubmissionRequestDto,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    const updated = await this.requisitionService.editDraft(
      id,
      body,
      user.id,
      correlationId ?? 'unknown',
    );

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Submission updated successfully',
      data: updated,
    };
  }

  /**
   * Delete draft
   */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete own draft' })
  @ApiResponse({ status: 204, description: 'Deleted' })
  async deleteDraft(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    await this.requisitionService.deleteDraft(id, user.id, correlationId ?? 'unknown');

    // No content response
    return;
  }

  /**
   * Submit draft
   */
  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit draft (assigns short number on first submit)' })
  @ApiResponse({ status: 200, description: 'Submitted' })
  async submit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SubmitRequestDto,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    const submitted = await this.requisitionService.submit(
      id,
      user.id,
      correlationId ?? 'unknown',
      body.namedFirstApproverUserId,
    );

    // Enqueue notification emails (FR-022)
    // Mail failure must NOT roll back domain transaction
    const cid = correlationId ?? 'unknown';
    await this.notifyService.notifySubmitted(id, cid);
    const firstApproverUserId = await this.setupService.getEffectiveFirstApprover({
      namedFirstApproverUserId: submitted.namedFirstApproverUserId,
      authorUserId: submitted.authorUserId,
    });
    if (firstApproverUserId) {
      await this.notifyService.notifyFirstApproverDecisionNeeded(
        id,
        firstApproverUserId,
        cid,
      );
    }

    return {
      status: HttpStatus.OK,
      correlationId: cid,
      message: 'Submission submitted successfully',
      data: submitted,
    };
  }

  /**
   * Withdraw before first decision
   */
  @Post(':id/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Withdraw before any first decision' })
  @ApiResponse({ status: 200, description: 'Back to draft' })
  async withdraw(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    const withdrawn = await this.requisitionService.withdraw(
      id,
      user.id,
      correlationId ?? 'unknown',
    );

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Submission withdrawn successfully',
      data: withdrawn,
    };
  }

  /**
   * Confirm approval decisions (first or finance stage)
   */
  @Post(':id/decisions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm line-by-line decisions (first or finance stage)' })
  @ApiResponse({ status: 200, description: 'Decisions confirmed' })
  async confirmDecisions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmDecisionsRequestDto,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    if (body.stage === 'FIRST') {
      await this.approvalService.confirmFirstDecisions(
        id,
        user.id,
        body.lines,
        correlationId ?? 'unknown',
      );
    } else {
      await this.approvalService.confirmFinanceDecisions(
        id,
        user.id,
        body.lines,
        correlationId ?? 'unknown',
      );
    }

    // Notifications are sent inside approval service methods

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: `${body.stage === 'FIRST' ? 'First' : 'Finance'} decisions confirmed successfully`,
    };
  }

  /**
   * Record payout (finance user only)
   */
  @Post(':id/payout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record payout (finance user only)' })
  @ApiResponse({ status: 200, description: 'Paid and closed' })
  async recordPayout(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: any, // RecordPayoutRequestDto
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    // Check finance role (FR-015)
    const isFinance = user.roles?.includes('finance');
    if (!isFinance) {
      throw ValidationException.forField(
        'role',
        'Recording payout requires the finance role',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    await this.payoutService.recordPayout(
      id,
      {
        method: body.method,
        paidAt: new Date(body.paidAt),
        payeeName: body.payeeName,
        mpesaReference: body.mpesaReference,
        mpesaPhone: body.mpesaPhone,
        chequeNumber: body.chequeNumber,
        chequeDate: body.chequeDate ? new Date(body.chequeDate) : undefined,
      },
      user.id,
      correlationId ?? 'unknown',
    );

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Payout recorded successfully',
    };
  }

  /**
   * Send nudge to first approver (US8)
   *
   * Finance can nudge when submission is waiting for first approval
   */
  @Post(':id/nudge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send nudge to first approver (finance only)' })
  @ApiResponse({ status: 200, description: 'Nudge sent' })
  async sendNudge(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note: string },
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    // Check finance role (US8: finance can nudge)
    const isFinance = user.roles?.includes('finance');
    if (!isFinance) {
      throw ValidationException.forField(
        'role',
        'Sending nudges requires the finance role',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    await this.nudgeService.sendNudge(id, user.id, body.note, correlationId ?? 'unknown');

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Nudge sent successfully',
    };
  }

  /**
   * Upload file (multipart)
   */
  @Post(':id/files')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload file (draft or editable only)' })
  @ApiResponse({ status: 201, description: 'File uploaded' })
  async uploadFile(
    @Param('id', ParseUUIDPipe) submissionId: string,
    @UploadedFile() file: Express.Multer.File,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    // Check submission exists and is editable
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    if (submission.authorUserId !== user.id) {
      throw ValidationException.forField(
        'submission',
        'You can only upload files to your own submissions',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Can only upload to drafts (FR-007)
    if (submission.status !== SubmissionStatus.DRAFT) {
      throw ValidationException.forField(
        'status',
        'Files can only be uploaded to drafts',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Check file count limit (FR-006)
    const fileCount = await this.prisma.requisitionFile.count({
      where: { submissionId },
    });

    if (fileCount >= 10) {
      throw ValidationException.forField(
        'files',
        'Maximum 10 files allowed per submission (FR-006)',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Validate file (FR-007)
    const fileValidation = this.storageService.validateFile(file.originalname, file.size);
    if (!fileValidation.valid) {
      throw ValidationException.forField('file', fileValidation.error!, ErrorCodes.VALIDATION_ERROR);
    }

    // Upload to storage
    const fileId = crypto.randomUUID();
    const storagePath = await this.storageService.uploadFile(
      submissionId,
      fileId,
      file.originalname,
      file.buffer,
    );

    // Create file record in transaction
    const fileRecord = await this.prisma.$transaction(async (tx) => {
      const record = await tx.requisitionFile.create({
        data: {
          id: fileId,
          submissionId,
          originalFileName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          storagePath,
          createdBy: user.id,
        },
      });

      // Log activity
      await this.activityService.logFileUploaded(
        submissionId,
        fileId,
        user.id,
        correlationId ?? 'unknown',
        file.originalname,
        tx,
      );

      return record;
    });

    const data: FileMetaDto = {
      id: fileRecord.id,
      originalFileName: fileRecord.originalFileName,
      mimeType: fileRecord.mimeType,
      sizeBytes: fileRecord.sizeBytes,
      storagePath: fileRecord.storagePath,
    };

    return {
      status: HttpStatus.CREATED,
      correlationId: correlationId ?? 'unknown',
      message: 'File uploaded successfully',
      data,
    };
  }

  /**
   * Get signed download URL (RBAC then signed URL)
   */
  @Post(':id/files/:fileId/download-url')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Issue short-lived signed download URL after RBAC' })
  @ApiResponse({ status: 200, description: 'Signed URL' })
  async getDownloadUrl(
    @Param('id', ParseUUIDPipe) submissionId: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    // Check submission exists and user can view
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    const canView = this.canViewSubmission(submission, user);
    if (!canView) {
      throw ValidationException.forField(
        'submission',
        'You do not have permission to access files from this submission',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Check file exists
    const file = await this.prisma.requisitionFile.findUnique({
      where: { id: fileId },
    });

    if (!file || file.submissionId !== submissionId) {
      throw ValidationException.forField('file', 'File not found', ErrorCodes.NOT_FOUND);
    }

    // Generate signed URL
    const signedUrl = await this.storageService.getSignedUrl(file.storagePath);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Download URL generated successfully',
      data: {
        url: signedUrl,
        expiresAt,
      },
    };
  }

  /**
   * Remove file (draft only)
   */
  @Delete(':id/files/:fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove file (draft only)' })
  @ApiResponse({ status: 204, description: 'File removed' })
  async removeFile(
    @Param('id', ParseUUIDPipe) submissionId: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    // Check submission exists and is editable
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    if (submission.authorUserId !== user.id) {
      throw ValidationException.forField(
        'submission',
        'You can only remove files from your own submissions',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Can only remove from drafts
    if (submission.status !== SubmissionStatus.DRAFT) {
      throw ValidationException.forField(
        'status',
        'Files can only be removed from drafts',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Check file exists
    const file = await this.prisma.requisitionFile.findUnique({
      where: { id: fileId },
    });

    if (!file || file.submissionId !== submissionId) {
      throw ValidationException.forField('file', 'File not found', ErrorCodes.NOT_FOUND);
    }

    // Delete from storage and database in transaction
    await this.prisma.$transaction(async (tx) => {
      // Delete from database
      await tx.requisitionFile.delete({
        where: { id: fileId },
      });

      // Log activity
      await this.activityService.logFileDeleted(
        submissionId,
        fileId,
        user.id,
        correlationId ?? 'unknown',
        file.originalFileName,
        tx,
      );
    });

    // Delete from storage (best effort, don't fail if already gone)
    try {
      await this.storageService.deleteFile(file.storagePath);
    } catch (error) {
      this.logger.warn(`Failed to delete file from storage: ${file.storagePath}`, error);
    }

    // No content response
    return;
  }

  /**
   * Check if user can view submission (RBAC helper)
   */
  private async canViewSubmission(
    submission: {
      authorUserId: string;
      namedFirstApproverUserId?: string | null;
    },
    user: AuthenticatedUser,
  ): Promise<boolean> {
    // Author can always view own
    if (submission.authorUserId === user.id) {
      return true;
    }

    const isCeo = !!user.roles?.includes('ceo');
    const isFinance = !!user.roles?.includes('finance');
    const isRoot = !!user.roles?.includes('setup_admin');
    const isFinanceStandIn = await this.setupService.isFinanceStandIn(user.id);
    const isCeoOwnApprover = await this.setupService.isCeoOwnApprover(user.id);
    const isFinanceOwnApprover = await this.setupService.isFinanceOwnApprover(user.id);

    if (isCeo || isFinance || isFinanceStandIn || isRoot || isCeoOwnApprover || isFinanceOwnApprover) {
      return true;
    }

    // Named approver can view submissions they're named on
    if (submission.namedFirstApproverUserId === user.id) {
      return true;
    }

    return false;
  }
}
