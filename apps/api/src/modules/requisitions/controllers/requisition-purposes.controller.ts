import {
  Controller,
  Get,
  Post,
  Body,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { User } from '../../../decorators/user.decorator';
import { CorrelationId } from '../../../decorators/correlation-id.decorator';
import { AuthenticatedUser } from '../../../types/express';
import { RequisitionPurposeService } from '../requisition-purpose.service';
import { CreatePurposeRequestDto } from '../../../dto/requisitions/requisition.dto';

/**
 * Requisition Purposes Controller
 *
 * User Story 1 (T029a): Purpose management
 *
 * Endpoints:
 * - GET  /requisition-purposes - List active purposes for dropdown
 * - POST /requisition-purposes - Add purpose (normalized unique)
 */
@ApiTags('Internal - Requisition Purposes')
@ApiBearerAuth()
@Controller('internal/requisition-purposes')
export class RequisitionPurposesController {
  constructor(
    private readonly purposeService: RequisitionPurposeService,
  ) {}

  /**
   * List active purposes for dropdown
   * FR-009: Shared list, active only
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List active purposes for dropdown' })
  @ApiResponse({ status: 200, description: 'Purposes retrieved' })
  async listPurposes(
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    const purposes = await this.purposeService.getActivePurposes();

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Purposes retrieved successfully',
      data: purposes,
    };
  }

  /**
   * Add purpose (normalized unique)
   * FR-009: Normalize (trim + lowercase), dedupe, preserve first spelling
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add purpose (normalized unique)' })
  @ApiResponse({ status: 201, description: 'Created or existing returned' })
  async createPurpose(
    @Body() body: CreatePurposeRequestDto,
    @User() user: AuthenticatedUser,
    @CorrelationId() correlationId?: string,
  ) {
    // Will reuse existing if normalized name matches (FR-009)
    const purpose = await this.purposeService.createOrReusePurpose(
      body.name,
      user.id,
      correlationId ?? 'unknown',
    );

    return {
      status: HttpStatus.CREATED,
      correlationId: correlationId ?? 'unknown',
      message: 'Purpose created or reused successfully',
      data: purpose,
    };
  }
}
