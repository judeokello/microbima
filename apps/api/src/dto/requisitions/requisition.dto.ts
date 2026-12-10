import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SubmissionType, SubmissionStatus, LineDecision, PayoutMethod } from '@prisma/client';

/**
 * Line input for create/update draft
 */
export class LineInputDto {
  @ApiPropertyOptional({ description: 'Line ID when updating existing line' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ description: 'Amount in whole Kenyan shillings', minimum: 1 })
  @IsInt()
  @Min(1)
  amountKes: number;

  @ApiProperty({ description: 'Purpose ID' })
  @IsUUID()
  @IsNotEmpty()
  purposeId: string;

  @ApiProperty({ description: 'Free-text description', minLength: 1 })
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiProperty({ description: 'Scheme ID' })
  @IsInt()
  schemeId: number;
}

/**
 * Create draft request (POST /requisitions)
 */
export class CreateDraftRequestDto {
  @ApiProperty({ enum: SubmissionType, description: 'Requisition or reimbursement' })
  @IsEnum(SubmissionType)
  type: SubmissionType;

  @ApiPropertyOptional({ description: 'Optional needed-by date', type: Date })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  neededByDate?: Date;

  @ApiProperty({ description: 'Line items (1-20)', type: [LineInputDto], minItems: 1, maxItems: 20 })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LineInputDto)
  lines: LineInputDto[];
}

/**
 * Update submission request (PATCH /requisitions/:id)
 */
export class UpdateSubmissionRequestDto {
  @ApiPropertyOptional({ description: 'Needed-by date', type: Date })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  neededByDate?: Date;

  @ApiPropertyOptional({ description: 'Updated line items', type: [LineInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LineInputDto)
  lines?: LineInputDto[];
}

/**
 * Submit request (POST /requisitions/:id/submit)
 */
export class SubmitRequestDto {
  @ApiPropertyOptional({ description: 'Named first approver when CEO unavailable' })
  @IsOptional()
  @IsUUID()
  namedFirstApproverUserId?: string;
}

/**
 * Line decision input
 */
export class LineDecisionInputDto {
  @ApiProperty({ description: 'Line ID' })
  @IsUUID()
  lineId: string;

  @ApiProperty({ enum: LineDecision, description: 'Approve or decline' })
  @IsEnum(LineDecision)
  decision: LineDecision;

  @ApiPropertyOptional({ description: 'Decline note (required when DECLINED)' })
  @IsOptional()
  @IsString()
  declineNote?: string;
}

/**
 * Confirm decisions request (POST /requisitions/:id/decisions)
 */
export class ConfirmDecisionsRequestDto {
  @ApiProperty({ enum: ['FIRST', 'FINANCE'], description: 'Which approval stage' })
  @IsEnum(['FIRST', 'FINANCE'])
  stage: 'FIRST' | 'FINANCE';

  @ApiProperty({ description: 'Per-line decisions', type: [LineDecisionInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LineDecisionInputDto)
  lines: LineDecisionInputDto[];
}

/**
 * Record payout request (POST /requisitions/:id/payout)
 */
export class RecordPayoutRequestDto {
  @ApiProperty({ enum: PayoutMethod, description: 'M-Pesa or cheque' })
  @IsEnum(PayoutMethod)
  method: PayoutMethod;

  @ApiProperty({ description: 'Date and time paid', type: Date })
  @IsDate()
  @Type(() => Date)
  paidAt: Date;

  @ApiProperty({ description: 'Payee name (staff or supplier)' })
  @IsString()
  @IsNotEmpty()
  payeeName: string;

  @ApiPropertyOptional({ description: 'M-Pesa transaction reference' })
  @IsOptional()
  @IsString()
  mpesaReference?: string;

  @ApiPropertyOptional({ description: 'M-Pesa phone number paid' })
  @IsOptional()
  @IsString()
  mpesaPhone?: string;

  @ApiPropertyOptional({ description: 'Cheque number' })
  @IsOptional()
  @IsString()
  chequeNumber?: string;

  @ApiPropertyOptional({ description: 'Date written on cheque', type: Date })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  chequeDate?: Date;
}

/**
 * Nudge request (POST /requisitions/:id/nudge)
 */
export class NudgeRequestDto {
  @ApiProperty({ description: 'Nudge note' })
  @IsString()
  @IsNotEmpty()
  note: string;
}

/**
 * List requisitions query
 */
export class ListRequisitionsQueryDto {
  @ApiPropertyOptional({ description: 'Page number', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Page size (max 15)', default: 15, maximum: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(15)
  pageSize?: number = 15;

  @ApiPropertyOptional({
    enum: ['all', 'waiting_first', 'approved', 'waiting_finance', 'declined', 'ready_to_pay', 'mine'],
    description: 'List filter',
  })
  @IsOptional()
  @IsString()
  list?: string = 'mine';

  @ApiPropertyOptional({ description: 'Filter by submitted date from', type: Date })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  submittedFrom?: Date;

  @ApiPropertyOptional({ description: 'Filter by submitted date to', type: Date })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  submittedTo?: Date;

  @ApiPropertyOptional({ description: 'Filter by author user ID' })
  @IsOptional()
  @IsUUID()
  authorUserId?: string;

  @ApiPropertyOptional({ description: 'Filter by scheme ID' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  schemeId?: number;

  @ApiPropertyOptional({ description: 'Filter by purpose ID' })
  @IsOptional()
  @IsUUID()
  purposeId?: string;
}

/**
 * File metadata response
 */
export class FileMetaDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  originalFileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty()
  storagePath: string;
}

/**
 * Submission summary (list item)
 */
export class SubmissionSummaryDto {
  @ApiProperty()
  id: string;

  @ApiPropertyOptional()
  shortNumber?: string;

  @ApiProperty({ enum: SubmissionType })
  type: SubmissionType;

  @ApiProperty({ enum: SubmissionStatus })
  status: SubmissionStatus;

  @ApiProperty()
  authorUserId: string;

  @ApiPropertyOptional()
  submittedAt?: Date;

  @ApiProperty()
  totalAmountKes: number;

  @ApiProperty()
  hasInactiveScheme: boolean;

  @ApiPropertyOptional({
    description: 'True when the current viewer is the person expected to act next',
  })
  viewerCanApprove?: boolean;
}

/**
 * Submission detail response
 */
export class SubmissionDetailDto extends SubmissionSummaryDto {
  @ApiPropertyOptional()
  neededByDate?: Date;

  @ApiPropertyOptional({ description: 'Author display name (BA displayName or email)' })
  authorDisplayName?: string;

  @ApiPropertyOptional()
  namedFirstApproverUserId?: string;

  @ApiPropertyOptional({ description: 'User currently expected to act' })
  pendingApproverUserId?: string;

  @ApiPropertyOptional({ description: 'Label for user currently expected to act' })
  pendingApproverDisplayName?: string;

  @ApiPropertyOptional({ enum: ['FIRST', 'FINANCE'] })
  viewerApprovalStage?: 'FIRST' | 'FINANCE';

  @ApiProperty({ type: [Object] })
  lines: any[];

  @ApiProperty({ type: [FileMetaDto] })
  files: FileMetaDto[];

  @ApiPropertyOptional()
  payout?: any;

  @ApiProperty()
  timestamps: {
    submittedAt?: Date;
    firstApprovalCompletedAt?: Date;
    financeApprovalCompletedAt?: Date;
    paidAt?: Date;
  };

  @ApiProperty({ type: [Object] })
  activity: any[];
}

/**
 * Paginated list response metadata
 */
export class PaginationMetaDto {
  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty()
  total: number;
}

/**
 * Create purpose request
 */
export class CreatePurposeRequestDto {
  @ApiProperty({ description: 'Purpose name' })
  @IsString()
  @IsNotEmpty()
  name: string;
}

/**
 * Approval setup
 */
export class ApprovalSetupDto {
  @ApiPropertyOptional({ description: 'Finance stand-in user ID' })
  @IsOptional()
  @IsUUID()
  financeStandInUserId?: string;

  @ApiPropertyOptional({ description: 'CEO\'s own first approver' })
  @IsOptional()
  @IsUUID()
  ceoOwnFirstApproverUserId?: string;

  @ApiPropertyOptional({ description: 'Finance\'s own second approver' })
  @IsOptional()
  @IsUUID()
  financeOwnSecondApproverUserId?: string;

  @ApiPropertyOptional({ description: 'CEO unavailable switch' })
  @IsOptional()
  @IsBoolean()
  ceoUnavailable?: boolean;

  @ApiPropertyOptional({ description: 'CEO unavailable from date', type: Date })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  ceoUnavailableFrom?: Date;

  @ApiPropertyOptional({ description: 'CEO unavailable to date', type: Date })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  ceoUnavailableTo?: Date;

  @ApiPropertyOptional({ description: 'SMS nudge enabled' })
  @IsOptional()
  @IsBoolean()
  smsNudgeEnabled?: boolean;
}
