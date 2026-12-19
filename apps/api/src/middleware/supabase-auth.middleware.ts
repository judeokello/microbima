import { Injectable, NestMiddleware, UnauthorizedException } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { SupabaseService } from '../services/supabase.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../types/express';
import { ErrorCodes } from '../enums/error-codes.enum';
import { getJwtAal, isStaffMfaExemptPath, requiresStaffMfa } from '../utils/staff-mfa.util';

@Injectable()
export class SupabaseAuthMiddleware implements NestMiddleware {
  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly prismaService: PrismaService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction) {
    // Only apply to internal API routes
    if (!req.path.startsWith('/api/internal') && !req.path.startsWith('/internal')) {
      return next();
    }

    // Skip authentication for health check endpoints
    const healthCheckPaths = [
      '/health',
      '/api/health',
      '/internal/health',
      '/api/internal/health'
    ];
    if (healthCheckPaths.includes(req.path) || healthCheckPaths.includes(req.originalUrl) || req.path.endsWith('/health')) {
      console.log('Skipping Supabase auth for health check endpoint:', req.path);
      return next();
    }

    // Skip authentication for bootstrap endpoints (one-time setup before users exist)
    if (req.path.startsWith('/api/internal/bootstrap') || req.path.startsWith('/internal/bootstrap')) {
      console.log('Skipping Supabase auth for bootstrap endpoint:', req.path);
      return next();
    }

    // Deep-link SMS: member has no session yet; context is uniform (non-enumerating) per FR-001a.
    if (
      req.method === 'GET' &&
      (req.path === '/api/internal/customer-portal/me/context' ||
        req.path.endsWith('/internal/customer-portal/me/context'))
    ) {
      console.log('Skipping Supabase auth for customer-portal login context:', req.path);
      return next();
    }

    console.log('Supabase Auth Middleware - Processing:', req.path);

    try {
      // Extract Bearer token from Authorization header
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        console.log('No Bearer token found in Authorization header');
        throw new UnauthorizedException('Bearer token required');
      }

      const token = authHeader.substring(7); // Remove 'Bearer ' prefix
      console.log('Extracted token:', token.substring(0, 20) + '...');

      // Verify the JWT token with Supabase
      const { data: { user }, error } = await this.supabaseService
        .getClient()
        .auth.getUser(token);

      if (error || !user) {
        console.log('Token validation failed:', error?.message);
        throw new UnauthorizedException('Invalid token');
      }

      console.log('Token validated successfully for user:', user.email);

      // Extract user metadata
      const userMetadata = user.user_metadata ?? {};
      const roles = userMetadata.roles ?? [];

      let staffMfaRequired = requiresStaffMfa(roles);
      if (!staffMfaRequired) {
        const ba = await this.prismaService.brandAmbassador.findFirst({
          where: { userId: user.id },
          select: { isStaff: true },
        });
        staffMfaRequired = ba?.isStaff === true;
      }

      if (
        staffMfaRequired &&
        getJwtAal(token) !== 'aal2' &&
        !isStaffMfaExemptPath(req.path, req.originalUrl)
      ) {
        throw new UnauthorizedException({
          error: {
            code: ErrorCodes.MFA_REQUIRED,
            message: 'Multi-factor authentication is required',
          },
        });
      }

      // Create authenticated user object
      const authenticatedUser: AuthenticatedUser = {
        id: user.id,
        email: user.email ?? '',
        roles,
        baId: userMetadata.baId,
        partnerId: userMetadata.partnerId ? parseInt(userMetadata.partnerId) : undefined,
      };

      // Set user in request for guards to access
      req['user'] = authenticatedUser;

      console.log('User authenticated:', {
        id: authenticatedUser.id,
        email: authenticatedUser.email,
        roles: authenticatedUser.roles,
        baId: authenticatedUser.baId,
        partnerId: authenticatedUser.partnerId,
      });

      next();
    } catch (error) {
      console.error('Supabase auth middleware error:', error);

      if (error instanceof UnauthorizedException) {
        throw error;
      }

      throw new UnauthorizedException('Authentication failed');
    }
  }
}
