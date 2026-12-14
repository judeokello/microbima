import { Module, NestModule, MiddlewareConsumer, RequestMethod } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { SentryModule } from '@sentry/nestjs/setup';
import { ConfigurationModule } from './config/config.module';
import { ConfigurationService } from './config/configuration.service';
import { PrismaModule } from './prisma/prisma.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ApiKeyAuthMiddleware } from './middleware/api-key-auth.middleware';
import { CorrelationIdMiddleware } from './middleware/correlation-id.middleware';
import { SupabaseAuthMiddleware } from './middleware/supabase-auth.middleware';
import { MpesaCallbackLoggerMiddleware } from './middleware/mpesa-callback-logger.middleware';
import { ExternalIntegrationsService } from './services/external-integrations.service';
import { CustomerService } from './services/customer.service';
import { PartnerManagementService } from './services/partner-management.service';
import { SupabaseService } from './services/supabase.service';
import { SosService } from './services/sos.service';
import { AgentRegistrationService } from './services/agent-registration.service';
import { MissingRequirementService } from './services/missing-requirement.service';
import { ProductManagementService } from './services/product-management.service';
import { PackagePricingService } from './services/package-pricing/package-pricing.service';
import { PolicyService } from './services/policy.service';
import { AdditionalPolicyService } from './services/additional-policy.service';
import { PolicyLifecycleService } from './services/policy-lifecycle.service';
import { PolicyLifecycleJobService } from './services/policy-lifecycle-job.service';
import { WaitingPeriodCompletionService } from './services/waiting-period-completion.service';
import { EntityStatusChangeService } from './services/entity-status-change.service';
import { UnderwriterService } from './services/underwriter.service';
import { MpesaPaymentsService } from './services/mpesa-payments.service';
import { PaymentAccountNumberService } from './services/payment-account-number.service';
import { SchemeContactService } from './services/scheme-contact.service';
import { PostpaidSchemePaymentService } from './services/postpaid-scheme-payment.service';
import { CustomerController } from './controllers/customer.controller';
import { InternalCustomerController } from './controllers/internal/customer.controller';
import { InternalPartnerManagementController } from './controllers/internal/partner-management.controller';
import { PublicPartnerManagementController } from './controllers/public/partner-management.controller';
import { SupabaseTestController } from './controllers/internal/supabase-test.controller';
import { ConnectionMonitorController } from './controllers/internal/connection-monitor.controller';
import { SosController } from './controllers/sos.controller';
import { AgentRegistrationController } from './controllers/internal/agent-registration.controller';
import { BootstrapController } from './controllers/internal/bootstrap.controller';
import { ProductManagementController } from './controllers/internal/product-management.controller';
import { PolicyController } from './controllers/internal/policy.controller';
import { UnderwriterController } from './controllers/internal/underwriter.controller';
import { UserController } from './controllers/internal/user.controller';
import { SessionConfigController } from './controllers/internal/session-config.controller';
import { MpesaPaymentsController } from './controllers/internal/mpesa-payments.controller';
import { MpesaIpnController } from './controllers/public/mpesa-ipn.controller';
import { MpesaStkPushController } from './controllers/internal/mpesa-stk-push.controller';
import { MpesaStkPushPublicController } from './controllers/public/mpesa-stk-push.controller';
import { RecoveryController } from './controllers/internal/recovery.controller';
import { PolicyLifecycleController, PolicyLifecycleOpsController } from './controllers/internal/policy-lifecycle.controller';
import { TestCustomersController } from './controllers/internal/test-customers.controller';
import { MpesaIpnService } from './services/mpesa-ipn.service';
import { MpesaStkPushService } from './services/mpesa-stk-push.service';
import { PremiumStatementService } from './services/premium-statement.service';
import { MpesaDarajaApiService } from './services/mpesa-daraja-api.service';
import { MpesaErrorMapperService } from './services/mpesa-error-mapper.service';
import { TestCustomersService } from './services/test-customers.service';
import { BootstrapUserService } from './services/bootstrap-user.service';
import { IpWhitelistGuard } from './guards/ip-whitelist.guard';
import { RootOnlyGuard } from './guards/root-only.guard';
import { BAAuthorizationGuard } from './guards/ba-authorization.guard';
import { MessagingModule } from './modules/messaging/messaging.module';
import { CustomerPortalModule } from './modules/customer-portal/customer-portal.module';
import { RequisitionsModule } from './modules/requisitions/requisitions.module';
import { PaymentStatusGateway } from './gateways/payment-status.gateway';
import { LctSyncService } from './modules/lct/lct-sync.service';
import { LctExportService } from './modules/lct/lct-export.service';
import { LctStorageService } from './modules/lct/lct-storage.service';
import { InternalLctExportsController } from './controllers/internal/lct-exports.controller';
import { HealthcareProvidersController } from './controllers/internal/healthcare-providers.controller';
import { HealthcareProviderService } from './services/healthcare-provider.service';
import { IdNumberRevealService } from './services/id-number-reveal.service';

@Module({
  imports: [
    SentryModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }]), // Default high; webhooks override with @Throttle(60, 60)
    ConfigurationModule,
    JwtModule.registerAsync({
      imports: [ConfigurationModule],
      inject: [ConfigurationService],
      useFactory: (config: ConfigurationService) => ({
        secret: config.jwt.secret,
        signOptions: { expiresIn: config.jwt.expiresIn },
      }),
    }),
    PrismaModule,
    MessagingModule,
    CustomerPortalModule,
    RequisitionsModule,
  ],
  controllers: [AppController, CustomerController, InternalCustomerController, InternalPartnerManagementController, PublicPartnerManagementController, SupabaseTestController, ConnectionMonitorController, SosController, AgentRegistrationController, BootstrapController, ProductManagementController, PolicyController, PolicyLifecycleController, PolicyLifecycleOpsController, UnderwriterController, UserController, SessionConfigController, MpesaPaymentsController, MpesaIpnController, MpesaStkPushController, MpesaStkPushPublicController, RecoveryController, TestCustomersController, InternalLctExportsController, HealthcareProvidersController],
  providers: [AppService, ExternalIntegrationsService, CustomerService, PartnerManagementService, SupabaseService, SosService, AgentRegistrationService, MissingRequirementService, ProductManagementService, PackagePricingService, PolicyService, AdditionalPolicyService, PolicyLifecycleService, PolicyLifecycleJobService, WaitingPeriodCompletionService, EntityStatusChangeService, UnderwriterService, MpesaPaymentsService, PaymentAccountNumberService, SchemeContactService, PostpaidSchemePaymentService, MpesaIpnService, MpesaStkPushService, MpesaDarajaApiService, MpesaErrorMapperService, TestCustomersService, BootstrapUserService, IpWhitelistGuard, RootOnlyGuard, BAAuthorizationGuard, PaymentStatusGateway, PremiumStatementService, LctSyncService, LctExportService, LctStorageService, HealthcareProviderService, IdNumberRevealService],
  exports: [PrismaModule], // Export PrismaModule so middleware can access PrismaService
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Log M-Pesa callbacks first (before other middleware)
    consumer
      .apply(MpesaCallbackLoggerMiddleware)
      .forRoutes({ path: 'public/mpayesa/*', method: RequestMethod.ALL });

    consumer
      .apply(CorrelationIdMiddleware)
      .forRoutes('*'); // Apply correlation ID to all routes

    consumer
      .apply(ApiKeyAuthMiddleware)
      .forRoutes('*'); // Apply API key auth to all routes

    consumer
      .apply(SupabaseAuthMiddleware)
      .forRoutes({ path: 'internal/*', method: RequestMethod.ALL }); // Apply Supabase auth to internal routes only
  }
}
