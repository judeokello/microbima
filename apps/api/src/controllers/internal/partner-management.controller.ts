import {
  Controller,
  Post,
  Get,
  Put,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  UsePipes,
  ValidationPipe,
  Logger,
  ForbiddenException,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
  ApiBearerAuth
} from '@nestjs/swagger';
import { PartnerManagementService } from '../../services/partner-management.service';
import { PartnerMapper } from '../../mappers/partner.mapper';
import { PartnerApiKeyMapper } from '../../mappers/partner-api-key.mapper';
import { CorrelationId } from '../../decorators/correlation-id.decorator';
import { UserId } from '../../decorators/user.decorator';
import {
  CreatePartnerRequestDto,
  CreatePartnerResponseDto,
  CreateBrandAmbassadorRequestDto,
  CreateBrandAmbassadorResponseDto,
  GenerateApiKeyRequestDto,
  GenerateApiKeyResponseDto,
  PartnerListResponseDto,
} from '../../dto/partner-management';
import { CreateBrandAmbassadorFromExistingUserRequestDto } from '../../dto/partner-management/create-brand-ambassador-from-existing-user-request.dto';
import { UpdateBrandAmbassadorRequestDto } from '../../dto/partner-management/update-brand-ambassador-request.dto';
import { UpdateBrandAmbassadorPasswordRequestDto } from '../../dto/partner-management/update-brand-ambassador-password-request.dto';
import { ErrorCodes } from '../../enums/error-codes.enum';

/**
 * Internal Partner Management Controller
 *
 * Provides internal API endpoints for partner management operations.
 * These endpoints are used by internal admin operations and do not require API key authentication.
 *
 * Endpoints:
 * - POST /internal/partner-management/partners - Create new partner
 * - GET /internal/partner-management/partners - List all partners (paginated)
 * - GET /internal/partner-management/partners/:id - Get partner by ID
 * - POST /internal/partner-management/api-keys - Generate API key for partner
 */
@ApiTags('Internal - Partner Management')
@ApiBearerAuth()
@Controller('internal/partner-management')
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
export class InternalPartnerManagementController {
  private readonly logger = new Logger(InternalPartnerManagementController.name);

  constructor(
    private readonly partnerManagementService: PartnerManagementService
  ) {}

  /**
   * Create a new partner (idempotent operation)
   * POST /internal/partner-management/partners
   */
  @Post('partners')
  @ApiOperation({
    summary: 'Create a new partner (Internal API)',
    description: 'Creates a new partner in the system. If a partner with the same name already exists, returns the existing partner with status 200. This endpoint is for internal admin use only.'
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Partner created successfully',
    type: CreatePartnerResponseDto
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Partner already exists',
    type: CreatePartnerResponseDto
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data'
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Internal server error'
  })
  async createPartner(
    @Body() createRequest: CreatePartnerRequestDto,
  ): Promise<CreatePartnerResponseDto> {
    this.logger.log(`[internal] Received request to create partner: ${createRequest.partnerName}`);

    try {
      // Create partner using the service (service handles idempotency)
      const result = await this.partnerManagementService.createPartner(
        {
          partnerName: createRequest.partnerName,
          website: createRequest.website,
          officeLocation: createRequest.officeLocation,
        },
        'internal'
      );

      // Convert to response DTO with appropriate status based on whether it was created - no correlation ID for internal API
      const response = PartnerMapper.toPartnerResponseDto(result.partner, '', result.wasCreated);
      // Set correlation ID to undefined for internal API
      response.correlationId = undefined;

      this.logger.log(`[internal] Partner ${result.wasCreated ? 'created' : 'retrieved'} successfully: ${result.partner.id}`);

      return response;
    } catch (error) {
      this.logger.error(`[internal] Error creating partner: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Get all partners (paginated)
   * GET /internal/partner-management/partners
   */
  @Get('partners')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get all partners (Internal API)',
    description: 'Retrieves a paginated list of all partners in the system. This endpoint is for internal admin use only.'
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number (default: 1)',
    example: 1
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Items per page (default: 10, max: 100)',
    example: 10
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Partners retrieved successfully',
    type: PartnerListResponseDto
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid pagination parameters'
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Internal server error'
  })
  async getPartners(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ): Promise<PartnerListResponseDto> {
    this.logger.log(`[internal] Received request to get partners, page: ${page}, limit: ${limit}`);

    try {
      // Get partners using the service
      const result = await this.partnerManagementService.getPartners(
        'internal',
        page ?? 1,
        limit ?? 10
      );

      // Convert to response DTO (no correlation ID for internal API)
      const response: PartnerListResponseDto = {
        status: 200,
        message: 'Partners retrieved successfully',
        correlationId: undefined, // No correlation ID for internal API
        data: {
          partners: result.partners.map(partner => PartnerMapper.toPartnerListItemDto(partner)),
          pagination: result.pagination,
        },
      };

      this.logger.log(`[internal] Retrieved ${result.partners.length} partners`);

      return response;
    } catch (error) {
      this.logger.error(`[internal] Error getting partners: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Get partner by ID
   * GET /internal/partner-management/partners/:id
   */
  @Get('partners/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get partner by ID (Internal API)',
    description: 'Retrieves a specific partner by their ID. This endpoint is for internal admin use only.'
  })
  @ApiParam({
    name: 'id',
    description: 'Partner ID',
    example: 'partner_123456789'
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Partner retrieved successfully',
    type: CreatePartnerResponseDto
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Partner not found'
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Internal server error'
  })
  async getPartnerById(
    @Param('id') partnerId: string,
  ): Promise<CreatePartnerResponseDto> {
    this.logger.log(`[internal] Received request to get partner: ${partnerId}`);

    try {
      // Get partner using the service
      const partner = await this.partnerManagementService.getPartnerById(
        Number(partnerId),
        'internal'
      );

      // Convert to response DTO (GET operation should return status 200) - no correlation ID for internal API
      const response = PartnerMapper.toPartnerResponseDto(partner, '', false);
      // Set correlation ID to undefined for internal API
      response.correlationId = undefined;

      this.logger.log(`[internal] Partner retrieved successfully: ${partnerId}`);

      return response;
    } catch (error) {
      this.logger.error(`[internal] Error getting partner: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Generate API key for a partner
   * POST /internal/partner-management/api-keys
   */
  @Post('api-keys')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Generate API key for partner (Internal API)',
    description: 'Generates a new API key for the specified partner. This endpoint is for internal admin use only.'
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'API key generated successfully',
    type: GenerateApiKeyResponseDto
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid partner ID or partner not found'
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Internal server error'
  })
  async generateApiKey(
    @Body() generateRequest: GenerateApiKeyRequestDto,
  ): Promise<GenerateApiKeyResponseDto> {
    this.logger.log(`[internal] Received request to generate API key for partner: ${generateRequest.partnerId}`);

    try {
      // Generate API key using the service
      const apiKeyData = await this.partnerManagementService.generateApiKey(
        Number(generateRequest.partnerId),
        'internal'
      );

      // Convert to response DTO - no correlation ID for internal API
      const response = PartnerApiKeyMapper.toApiKeyResponseDto(apiKeyData, '');
      // Set correlation ID to undefined for internal API
      response.correlationId = undefined;

      this.logger.log(`[internal] API key generated successfully for partner: ${generateRequest.partnerId}`);

      return response;
    } catch (error) {
      this.logger.error(`[internal] Error generating API key: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Create a new Brand Ambassador for a partner
   */
  @Post('partners/:partnerId/brand-ambassadors')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create Brand Ambassador',
    description: 'Create a new Brand Ambassador for a specific partner.',
  })
  @ApiParam({
    name: 'partnerId',
    description: 'Partner ID',
    type: 'number',
    example: 1,
  })
  @ApiResponse({
    status: 201,
    description: 'Brand Ambassador created successfully',
    type: CreateBrandAmbassadorResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - validation failed',
  })
  @ApiResponse({
    status: 404,
    description: 'Partner not found',
  })
  @ApiResponse({
    status: 409,
    description: 'Brand Ambassador already exists for this user',
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error',
  })
  async createBrandAmbassador(
    @Param('partnerId') partnerId: number,
    @Body() dto: CreateBrandAmbassadorRequestDto,
    @CorrelationId() correlationId: string,
  ): Promise<CreateBrandAmbassadorResponseDto> {
    try {
      this.logger.log(`[${correlationId}] Creating Brand Ambassador for partner ${partnerId}`);

      const brandAmbassador = await this.partnerManagementService.createBrandAmbassador(partnerId, dto, correlationId);

      const response: CreateBrandAmbassadorResponseDto = {
        id: brandAmbassador.id,
        userId: brandAmbassador.userId,
        partnerId: brandAmbassador.partnerId,
        displayName: brandAmbassador.displayName,
        phoneNumber: brandAmbassador.phoneNumber ?? undefined,
        perRegistrationRateCents: brandAmbassador.perRegistrationRateCents,
        isActive: brandAmbassador.isActive,
        isStaff: brandAmbassador.isStaff,
        createdAt: brandAmbassador.createdAt,
        updatedAt: brandAmbassador.updatedAt,
      };

      this.logger.log(`[${correlationId}] ✅ Brand Ambassador created successfully: ${brandAmbassador.id}`);
      return response;
    } catch (error) {
      this.logger.error(`[${correlationId}] Error creating Brand Ambassador: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Create a Brand Ambassador from an existing user
   */
  @Post('partners/:partnerId/brand-ambassadors/from-existing-user')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create Brand Ambassador from existing user',
    description: 'Create a Brand Ambassador record for an existing user (for bootstrap scenarios).',
  })
  @ApiParam({
    name: 'partnerId',
    description: 'Partner ID',
    type: 'number',
    example: 1,
  })
  @ApiResponse({
    status: 201,
    description: 'Brand Ambassador created successfully',
    type: CreateBrandAmbassadorResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - validation failed',
  })
  @ApiResponse({
    status: 404,
    description: 'Partner not found',
  })
  @ApiResponse({
    status: 409,
    description: 'Brand Ambassador already exists for this user',
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error',
  })
  async createBrandAmbassadorFromExistingUser(
    @Param('partnerId') partnerId: number,
    @Body() dto: CreateBrandAmbassadorFromExistingUserRequestDto,
    @CorrelationId() correlationId: string,
  ): Promise<CreateBrandAmbassadorResponseDto> {
    try {
      this.logger.log(`[${correlationId}] Creating Brand Ambassador from existing user ${dto.userId} for partner ${partnerId}`);

      const brandAmbassador = await this.partnerManagementService.createBrandAmbassadorFromExistingUser(partnerId, dto, correlationId);

      const response: CreateBrandAmbassadorResponseDto = {
        id: brandAmbassador.id,
        userId: brandAmbassador.userId,
        partnerId: brandAmbassador.partnerId,
        displayName: brandAmbassador.displayName,
        phoneNumber: brandAmbassador.phoneNumber ?? undefined,
        perRegistrationRateCents: brandAmbassador.perRegistrationRateCents,
        isActive: brandAmbassador.isActive,
        isStaff: brandAmbassador.isStaff,
        createdAt: brandAmbassador.createdAt,
        updatedAt: brandAmbassador.updatedAt,
      };

      this.logger.log(`[${correlationId}] ✅ Brand Ambassador created successfully from existing user: ${brandAmbassador.id}`);
      return response;
    } catch (error) {
      this.logger.error(`[${correlationId}] Error creating Brand Ambassador from existing user: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Get all Brand Ambassadors (paginated)
   */
  @Get('brand-ambassadors')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get all Brand Ambassadors (Internal API)',
    description:
      'Retrieves a paginated list of Brand Ambassadors. Non-root viewers never see the root (bootstrap) user. Internal admin use only.',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number (default: 1)',
    example: 1
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Items per page (default: 10, max: 100)',
    example: 10
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Brand Ambassadors retrieved successfully',
    schema: {
      type: 'object',
      properties: {
        brandAmbassadors: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', example: '123e4567-e89b-12d3-a456-426614174000' },
              userId: { type: 'string', example: '123e4567-e89b-12d3-a456-426614174001' },
              partnerId: { type: 'number', example: 1 },
              displayName: { type: 'string', example: 'John Doe' },
              phoneNumber: { type: 'string', example: '+254700000000' },
              email: { type: 'string', example: 'agent@example.com', nullable: true },
              perRegistrationRateCents: { type: 'number', example: 500 },
              isActive: { type: 'boolean', example: true },
              isStaff: { type: 'boolean', example: false },
              mfaEnrolled: { type: 'boolean', example: false },
              isBootstrapUser: { type: 'boolean', example: false },
              createdAt: { type: 'string', format: 'date-time' },
              updatedAt: { type: 'string', format: 'date-time' },
              lastSignInAt: { type: 'string', format: 'date-time', nullable: true },
              isOnline: { type: 'boolean', example: false },
              customersRegistered: { type: 'number', example: 12 },
              partner: {
                type: 'object',
                properties: {
                  id: { type: 'number', example: 1 },
                  partnerName: { type: 'string', example: 'Sample Partner' },
                  isActive: { type: 'boolean', example: true }
                }
              }
            }
          }
        },
        pagination: {
          type: 'object',
          properties: {
            page: { type: 'number', example: 1 },
            limit: { type: 'number', example: 10 },
            total: { type: 'number', example: 25 },
            totalPages: { type: 'number', example: 3 }
          }
        }
      }
    }
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid pagination parameters'
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Internal server error'
  })
  async getAllBrandAmbassadors(
    @CorrelationId() correlationId: string,
    @UserId() userId: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    try {
      this.logger.log(`[${correlationId}] Getting all Brand Ambassadors, page: ${page}, limit: ${limit}`);

      const result = await this.partnerManagementService.getAllBrandAmbassadors(
        correlationId,
        page ?? 1,
        limit ?? 10,
        userId,
      );

      this.logger.log(`[${correlationId}] ✅ Retrieved ${result.brandAmbassadors.length} brand ambassadors`);
      return result;
    } catch (error) {
      this.logger.error(`[${correlationId}] Error getting brand ambassadors: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Paginated login/logout history for a Brand Ambassador (from auth.audit_log_entries)
   */
  @Get('brand-ambassadors/:id/login-history')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get Brand Ambassador login history',
    description:
      'Returns paginated login and logout events from Supabase auth.audit_log_entries for the BA user.',
  })
  @ApiParam({
    name: 'id',
    description: 'Brand Ambassador ID',
    type: 'string',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number (default: 1)',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Items per page (default: 20, max: 100)',
    example: 20,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Login history retrieved successfully',
    schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              action: { type: 'string', example: 'login' },
              createdAt: { type: 'string', format: 'date-time' },
              ipAddress: { type: 'string', nullable: true },
            },
          },
        },
        pagination: {
          type: 'object',
          properties: {
            page: { type: 'number' },
            limit: { type: 'number' },
            total: { type: 'number' },
            totalPages: { type: 'number' },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 404,
    description: 'Brand Ambassador not found',
  })
  async getBrandAmbassadorLoginHistory(
    @Param('id') id: string,
    @UserId() userId: string,
    @CorrelationId() correlationId: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    try {
      this.logger.log(
        `[${correlationId}] Getting login history for Brand Ambassador ${id}, page: ${page}, limit: ${limit}`,
      );

      const result = await this.partnerManagementService.getBrandAmbassadorLoginHistory(
        id,
        correlationId,
        page ?? 1,
        limit ?? 20,
        userId,
      );

      this.logger.log(
        `[${correlationId}] ✅ Retrieved ${result.items.length} login history items for BA ${id}`,
      );
      return result;
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Error getting login history: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Check Brand Ambassador active status by User ID
   */
  @Get('brand-ambassadors/check-status/:userId')
  @ApiOperation({
    summary: 'Check Brand Ambassador active status',
    description: 'Check if a Brand Ambassador exists and is active for a specific user ID.',
  })
  @ApiParam({
    name: 'userId',
    description: 'Supabase User ID',
    type: 'string',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'Brand Ambassador status checked successfully',
    schema: {
      type: 'object',
      properties: {
        isActive: { type: 'boolean', example: true },
        exists: { type: 'boolean', example: true },
        isStaff: { type: 'boolean', example: false },
      },
    },
  })
  async checkBrandAmbassadorActiveStatus(
    @Param('userId') userId: string,
    @CorrelationId() correlationId: string,
  ) {
    try {
      this.logger.log(`[${correlationId}] Checking Brand Ambassador active status for user: ${userId}`);

      const status = await this.partnerManagementService.checkBrandAmbassadorActiveStatus(userId);

      this.logger.log(`[${correlationId}] ✅ Brand Ambassador status checked: exists=${status.exists}, isActive=${status.isActive}`);
      return status;
    } catch (error) {
      this.logger.error(`[${correlationId}] Error checking Brand Ambassador status: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Get Brand Ambassador by User ID
   */
  @Get('brand-ambassadors/by-user/:userId')
  @ApiOperation({
    summary: 'Get Brand Ambassador by User ID',
    description: 'Get Brand Ambassador information for a specific user.',
  })
  @ApiParam({
    name: 'userId',
    description: 'Supabase User ID',
    type: 'string',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'Brand Ambassador found successfully',
  })
  @ApiResponse({
    status: 404,
    description: 'Brand Ambassador not found',
  })
  async getBrandAmbassadorByUserId(
    @Param('userId') userId: string,
    @CorrelationId() correlationId: string,
  ) {
    try {
      this.logger.log(`[${correlationId}] Getting Brand Ambassador for user: ${userId}`);

      const brandAmbassador = await this.partnerManagementService.getBrandAmbassadorByUserId(userId);

      this.logger.log(`[${correlationId}] ✅ Brand Ambassador found: ${brandAmbassador.id}`);
      return brandAmbassador;
    } catch (error) {
      this.logger.error(`[${correlationId}] Error getting Brand Ambassador: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Update Brand Ambassador
   */
  @Put('brand-ambassadors/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Update Brand Ambassador',
    description: 'Update an existing Brand Ambassador. Only provided fields will be updated.',
  })
  @ApiParam({
    name: 'id',
    description: 'Brand Ambassador ID',
    type: 'string',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'Brand Ambassador updated successfully',
    type: CreateBrandAmbassadorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Brand Ambassador not found',
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - validation failed',
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error',
  })
  async updateBrandAmbassador(
    @Param('id') id: string,
    @Body() dto: UpdateBrandAmbassadorRequestDto,
    @UserId() userId: string,
    @CorrelationId() correlationId: string,
  ): Promise<CreateBrandAmbassadorResponseDto> {
    try {
      this.logger.log(`[${correlationId}] Updating Brand Ambassador: ${id}`);

      const updatedBA = await this.partnerManagementService.updateBrandAmbassador(
        id,
        dto,
        userId,
        correlationId
      );

      const response: CreateBrandAmbassadorResponseDto = {
        id: updatedBA.id,
        userId: updatedBA.userId,
        partnerId: updatedBA.partnerId,
        displayName: updatedBA.displayName,
        phoneNumber: updatedBA.phoneNumber ?? undefined,
        perRegistrationRateCents: updatedBA.perRegistrationRateCents,
        isActive: updatedBA.isActive,
        isStaff: updatedBA.isStaff,
        createdAt: updatedBA.createdAt,
        updatedAt: updatedBA.updatedAt,
      };

      this.logger.log(`[${correlationId}] ✅ Brand Ambassador updated successfully: ${updatedBA.id}`);
      return response;
    } catch (error) {
      this.logger.error(`[${correlationId}] Error updating Brand Ambassador: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Check whether the authenticated user is the bootstrap (root) user.
   */
  @Get('auth/is-bootstrap')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check if current user is bootstrap (root) user',
    description:
      'Returns whether the authenticated user is the first user created in the system. Used to gate setup_admin role assignment in admin UI.',
  })
  @ApiResponse({
    status: 200,
    description: 'Bootstrap status retrieved',
    schema: {
      type: 'object',
      properties: {
        isBootstrap: { type: 'boolean', example: true },
      },
    },
  })
  async getIsBootstrap(
    @UserId() userId: string,
    @CorrelationId() correlationId: string,
  ): Promise<{ isBootstrap: boolean }> {
    this.logger.log(`[${correlationId}] Checking bootstrap status for user ${userId}`);
    const isBootstrap = await this.partnerManagementService.isBootstrapUser(userId);
    return { isBootstrap };
  }

  /**
   * Get Brand Ambassador roles
   */
  @Get('brand-ambassadors/:id/roles')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get Brand Ambassador roles',
    description: 'Get the user roles for a Brand Ambassador from user metadata.',
  })
  @ApiParam({
    name: 'id',
    description: 'Brand Ambassador ID',
    type: 'string',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'Roles retrieved successfully',
    schema: {
      type: 'object',
      properties: {
        roles: {
          type: 'array',
          items: { type: 'string' },
          example: ['brand_ambassador', 'registration_admin'],
        },
      },
    },
  })
  @ApiResponse({
    status: 404,
    description: 'Brand Ambassador not found',
  })
  async getBrandAmbassadorRoles(
    @Param('id') id: string,
    @UserId() userId: string,
    @CorrelationId() correlationId: string,
  ) {
    try {
      this.logger.log(`[${correlationId}] Getting roles for Brand Ambassador: ${id}`);

      const roles = await this.partnerManagementService.getBrandAmbassadorRoles(
        id,
        correlationId,
        userId,
      );

      this.logger.log(`[${correlationId}] ✅ Roles retrieved successfully for Brand Ambassador: ${id}`);
      return { roles };
    } catch (error) {
      this.logger.error(`[${correlationId}] Error getting roles: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Update Brand Ambassador password
   */
  @Put('brand-ambassadors/:id/password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Update Brand Ambassador password',
    description: 'Update the password for a Brand Ambassador. No email notification will be sent.',
  })
  @ApiParam({
    name: 'id',
    description: 'Brand Ambassador ID',
    type: 'string',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'Password updated successfully',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: true },
      },
    },
  })
  @ApiResponse({
    status: 404,
    description: 'Brand Ambassador not found',
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - validation failed',
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error',
  })
  async updateBrandAmbassadorPassword(
    @Param('id') id: string,
    @Body() dto: UpdateBrandAmbassadorPasswordRequestDto,
    @UserId() userId: string,
    @CorrelationId() correlationId: string,
  ) {
    try {
      this.logger.log(`[${correlationId}] Updating password for Brand Ambassador: ${id}`);

      const result = await this.partnerManagementService.updateBrandAmbassadorPassword(
        id,
        dto.password,
        correlationId,
        userId,
      );

      this.logger.log(`[${correlationId}] ✅ Password updated successfully for Brand Ambassador: ${id}`);
      return result;
    } catch (error) {
      this.logger.error(`[${correlationId}] Error updating password: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Reset Brand Ambassador TOTP factors
   */
  @Post('brand-ambassadors/:id/mfa/reset')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset Brand Ambassador authenticator',
    description: 'Deletes enrolled TOTP factors so the staff user can set up 2FA again on next login.',
  })
  @ApiParam({
    name: 'id',
    description: 'Brand Ambassador ID',
    type: 'string',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'Authenticator reset successfully',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: true },
        mfaEnrolled: { type: 'boolean', example: false },
      },
    },
  })
  async resetBrandAmbassadorMfa(
    @Param('id') id: string,
    @UserId() userId: string,
    @CorrelationId() correlationId: string,
    @Req() req: Request,
  ) {
    const roles = req.user?.roles ?? [];
    if (!roles.map(String).includes('registration_admin')) {
      throw new ForbiddenException({
        error: {
          code: ErrorCodes.INSUFFICIENT_PERMISSIONS,
          message: 'Only registration admins can reset authenticator enrollment',
        },
      });
    }

    try {
      this.logger.log(`[${correlationId}] Resetting MFA for Brand Ambassador: ${id}`);
      const result = await this.partnerManagementService.resetBrandAmbassadorMfa(
        id,
        correlationId,
        userId,
      );
      this.logger.log(`[${correlationId}] ✅ MFA reset successfully for Brand Ambassador: ${id}`);
      return result;
    } catch (error) {
      this.logger.error(`[${correlationId}] Error resetting MFA: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }

  /**
   * Clean up user metadata for all Brand Ambassadors
   */
  @Post('brand-ambassadors/cleanup-metadata')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Clean up user metadata for all Brand Ambassadors',
    description: 'Removes duplicate fields from user metadata (displayName, phone, partnerId, perRegistrationRateCents, email_verified) and keeps only the roles array. This ensures single source of truth for BA data in the database.',
  })
  @ApiResponse({
    status: 200,
    description: 'Metadata cleanup completed',
    schema: {
      type: 'object',
      properties: {
        cleanedCount: { type: 'number', example: 5 },
        totalProcessed: { type: 'number', example: 5 },
        message: { type: 'string' },
      },
    },
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error',
  })
  async cleanupBrandAmbassadorMetadata(
    @CorrelationId() correlationId: string,
  ) {
    try {
      this.logger.log(`[${correlationId}] Starting Brand Ambassador metadata cleanup`);

      const cleanedCount = await this.partnerManagementService.cleanupBrandAmbassadorMetadata(correlationId);

      this.logger.log(`[${correlationId}] ✅ Metadata cleanup completed: ${cleanedCount} users cleaned`);

      return {
        cleanedCount,
        message: `Successfully cleaned metadata for ${cleanedCount} Brand Ambassador(s)`,
      };
    } catch (error) {
      this.logger.error(`[${correlationId}] Error cleaning metadata: ${error instanceof Error ? error.message : 'Unknown error'}`, error instanceof Error ? error.stack : undefined);
      throw error;
    }
  }
}
