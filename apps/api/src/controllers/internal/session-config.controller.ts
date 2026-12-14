import { Controller, Get, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SystemSettingsService } from '../../modules/messaging/settings/system-settings.service';
import { CorrelationId } from '../../decorators/correlation-id.decorator';

/**
 * Session config for authenticated portal users (agents + staff).
 * Idle timeout is enforced client-side because Supabase Auth inactivity_timeout is Pro-only.
 */
@ApiTags('Internal - Session')
@ApiBearerAuth()
@Controller('internal/session-config')
export class SessionConfigController {
  constructor(private readonly systemSettings: SystemSettingsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get portal session idle timeout settings',
    description:
      'Returns idle and warning minutes used by the agent portal to enforce session expiry on Free-tier Supabase.',
  })
  @ApiResponse({
    status: 200,
    description: 'Session idle config retrieved',
  })
  async getSessionConfig(@CorrelationId() correlationId?: string) {
    const snapshot = await this.systemSettings.getSnapshot();
    const idleTimeoutMinutes = Math.max(1, snapshot.sessionIdleTimeoutMinutes);
    const warningMinutes = Math.max(
      1,
      Math.min(snapshot.sessionIdleWarningMinutes, idleTimeoutMinutes),
    );

    return {
      status: HttpStatus.OK,
      correlationId: correlationId ?? 'unknown',
      message: 'Session config retrieved successfully',
      data: {
        idleTimeoutMinutes,
        warningMinutes,
      },
    };
  }
}
