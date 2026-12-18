import { Injectable, Logger, forwardRef, Inject, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { CronJob } from 'cron';
import { SchedulerRegistry } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { MpesaDarajaApiService } from './mpesa-daraja-api.service';
import { MpesaErrorMapperService } from './mpesa-error-mapper.service';
import { ConfigurationService } from '../config/configuration.service';
import { PolicyService } from './policy.service';
import { PolicyLifecycleService } from './policy-lifecycle.service';
import { PaymentMessagingService } from '../modules/messaging/payment-messaging.service';
import {
  InitiateStkPushDto,
  StkPushRequestResponseDto,
  StkPushCallbackDto,
  MpesaCallbackResponseDto,
} from '../dto/mpesa-stk-push/mpesa-stk-push.dto';
import { normalizePhoneNumber } from '../utils/phone-number.util';
import { markReportItemsMappedIfPaymentExists } from '../utils/mpesa-report-item-flags.util';
import { MpesaStkPushStatus, MpesaPaymentSource } from '@prisma/client';
import { ValidationException } from '../exceptions/validation.exception';
import { ErrorCodes } from '../enums/error-codes.enum';
import * as Sentry from '@sentry/nestjs';
import { PaymentStatusGateway, PaymentStatusUpdate } from '../gateways/payment-status.gateway';

/**
 * M-Pesa STK Push Service
 *
 * Handles STK Push payment request initiation, callback processing, payment record creation,
 * and periodic jobs (expiration check, missing IPN check).
 */
@Injectable()
export class MpesaStkPushService implements OnModuleInit {
  private readonly logger = new Logger(MpesaStkPushService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly mpesaDarajaApiService: MpesaDarajaApiService,
    private readonly mpesaErrorMapper: MpesaErrorMapperService,
    private readonly configService: ConfigurationService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly jwtService: JwtService,
    @Inject(forwardRef(() => PolicyService))
    private readonly policyService: PolicyService,
    private readonly paymentMessagingService: PaymentMessagingService,
    private readonly policyLifecycleService: PolicyLifecycleService,
    @Inject(forwardRef(() => PaymentStatusGateway))
    private readonly paymentStatusGateway: PaymentStatusGateway
  ) {}

  onModuleInit() {
    const expirationIntervalMinutes = this.configService.mpesa.stkPushExpirationCheckIntervalMinutes;
    const expirationCron = `*/${expirationIntervalMinutes} * * * *`;
    const expirationJob = new CronJob(expirationCron, () => {
      const correlationId = `expiry-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      this.markExpiredStkPushRequests(correlationId).catch((err) =>
        this.logger.error(
          JSON.stringify({
            event: 'STK_PUSH_EXPIRATION_JOB_ERROR',
            correlationId,
            error: err instanceof Error ? err.message : String(err),
            timestamp: new Date().toISOString(),
          })
        )
      );
    });
    this.schedulerRegistry.addCronJob('stk-push-expiration', expirationJob);
    expirationJob.start();
    this.logger.log(
      `STK Push expiration job scheduled every ${expirationIntervalMinutes} minute(s) (cron: ${expirationCron})`
    );

    // Query job for checking pending STK Push status
    if (this.configService.mpesa.stkPushQueryEnabled) {
      const queryIntervalSeconds = this.configService.mpesa.stkPushWorkerQueryIntervalSeconds;
      const queryCron = `*/${queryIntervalSeconds} * * * * *`;
      const queryJob = new CronJob(queryCron, () => {
        const correlationId = `query-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
        this.queryStkPushRequests(correlationId).catch((err) =>
          this.logger.error(
            JSON.stringify({
              event: 'STK_PUSH_QUERY_JOB_ERROR',
              correlationId,
              error: err instanceof Error ? err.message : String(err),
              timestamp: new Date().toISOString(),
            })
          )
        );
      });
      this.schedulerRegistry.addCronJob('stk-push-query', queryJob);
      queryJob.start();
      this.logger.log(
        `STK Push query job scheduled every ${queryIntervalSeconds} second(s) (cron: ${queryCron})`
      );
    } else {
      this.logger.log('STK Push query job disabled (MPESA_STK_PUSH_QUERY_ENABLED=false)');
    }

    const missingIpnJob = new CronJob('0 * * * *', () => {
      const correlationId = `missing-ipn-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      this.checkMissingIpn(correlationId).catch((err) =>
        this.logger.error(
          JSON.stringify({
            event: 'MISSING_IPN_JOB_ERROR',
            correlationId,
            error: err instanceof Error ? err.message : String(err),
            timestamp: new Date().toISOString(),
          })
        )
      );
    });
    this.schedulerRegistry.addCronJob('missing-ipn-check', missingIpnJob);
    missingIpnJob.start();
    this.logger.log('Missing IPN check job scheduled hourly (cron: 0 * * * *)');
  }

  /**
   * Get user-friendly status message for UI display
   *
   * @param status - STK Push status
   * @param resultDesc - Optional result description from M-Pesa
   * @returns User-friendly message
   */
  private getStatusMessage(status: MpesaStkPushStatus, resultDesc?: string): string {
    switch (status) {
      case MpesaStkPushStatus.PENDING:
        return 'Waiting for customer to enter M-Pesa PIN...';
      case MpesaStkPushStatus.COMPLETED:
        return 'Payment completed successfully!';
      case MpesaStkPushStatus.FAILED:
        return resultDesc ?? 'Payment failed. Please try again.';
      case MpesaStkPushStatus.CANCELLED:
        return 'Payment was cancelled by customer.';
      case MpesaStkPushStatus.EXPIRED:
        return 'Payment request expired. Please try again.';
      default:
        return 'Processing payment...';
    }
  }

  /**
   * Initiate STK Push request
   *
   * Creates STK Push request record and sends payment prompt to customer's phone.
   *
   * @param dto - STK Push initiation data
   * @param correlationId - Correlation ID for logging
   * @param userId - Optional user ID who initiated the request
   * @returns STK Push request details
   */
  async initiateStkPush(
    dto: InitiateStkPushDto,
    correlationId: string,
    userId?: string
  ): Promise<StkPushRequestResponseDto> {
    let stkPushRequest: { id: string } | null = null;
    try {
      this.logger.log(
        JSON.stringify({
          event: 'STK_PUSH_INITIATION_START',
          correlationId,
          phoneNumber: dto.phoneNumber,
          amount: dto.amount,
          accountReference: dto.accountReference,
          timestamp: new Date().toISOString(),
        })
      );

      // Validate and normalize phone number
      const normalizedPhone = normalizePhoneNumber(dto.phoneNumber);

      // Validate amount
      if (dto.amount < 1 || dto.amount > 70000) {
        throw ValidationException.forField(
          'amount',
          'Amount must be between 1 and 70,000 KES',
          ErrorCodes.VALIDATION_ERROR
        );
      }

      // Validate account reference exists (check policy payment account number)
      const policy = await this.prismaService.policy.findFirst({
        where: {
          paymentAcNumber: dto.accountReference,
        },
      });

      if (!policy) {
        throw ValidationException.forField(
          'accountReference',
          `Policy with payment account number '${dto.accountReference}' not found`,
          ErrorCodes.NOT_FOUND
        );
      }

      // Calculate initial nextQueryAt (first query delay)
      const firstQueryDelaySeconds = this.configService.mpesa.stkPushFirstQueryDelaySeconds;
      const nextQueryAt = this.configService.mpesa.stkPushQueryEnabled
        ? new Date(Date.now() + firstQueryDelaySeconds * 1000)
        : null;

      // Create STK Push request record (id is auto-generated UUID by Prisma)
      stkPushRequest = await this.prismaService.mpesaStkPushRequest.create({
        data: {
          phoneNumber: normalizedPhone,
          amount: dto.amount,
          accountReference: dto.accountReference,
          transactionDesc: dto.transactionDesc ?? null,
          status: MpesaStkPushStatus.PENDING,
          nextQueryAt, // Set initial query time if query enabled
          initiatedBy: userId ?? null,
        },
      });

      this.logger.log(
        JSON.stringify({
          event: 'STK_PUSH_REQUEST_CREATED',
          correlationId,
          stkPushRequestId: stkPushRequest.id,
          timestamp: new Date().toISOString(),
        })
      );

      // Call M-Pesa Daraja API with the auto-generated id as MerchantRequestID
      const mpesaResponse = await this.mpesaDarajaApiService.initiateStkPush(
        normalizedPhone,
        dto.amount,
        dto.accountReference,
        stkPushRequest.id,
        this.configService.mpesa.stkPushCallbackUrl,
        correlationId
      );

      // Update STK Push request with CheckoutRequestID and request/response payloads for troubleshooting
      const updatedRequest = await this.prismaService.mpesaStkPushRequest.update({
        where: { id: stkPushRequest.id },
        data: {
          checkoutRequestId: mpesaResponse.CheckoutRequestID,
          requestPayload: mpesaResponse.requestPayload ?? null,
          responsePayload: mpesaResponse.responsePayload ?? null,
        },
      });

      // Success logging with key details
      this.logger.log(
        JSON.stringify({
          event: 'STK_PUSH_INITIATED',
          correlationId,
          stkPushRequestId: updatedRequest.id,
          checkoutRequestId: mpesaResponse.CheckoutRequestID,
          keyDetails: {
            phoneNumber: normalizedPhone,
            amount: dto.amount,
            accountReference: dto.accountReference,
          },
          timestamp: new Date().toISOString(),
        })
      );

      // Metric: STK Push requests initiated
      this.logger.log(
        JSON.stringify({
          event: 'METRIC_STK_PUSH_INITIATED',
          metricType: 'counter',
          metricName: 'stk_push_requests_initiated',
          value: 1,
          correlationId,
          timestamp: new Date().toISOString(),
        })
      );

      // Generate WebSocket authentication token (payment-scoped JWT)
      const wsToken = await this.jwtService.signAsync(
        {
          sub: updatedRequest.id, // stkPushRequestId
          purpose: 'payment_status_ws',
        },
        {
          secret: this.configService.jwt.secret,
          expiresIn: '90m', // 90 minutes (longer than STK push timeout)
        }
      );

      return {
        id: updatedRequest.id,
        checkoutRequestID: mpesaResponse.CheckoutRequestID,
        merchantRequestID: updatedRequest.id,
        status: updatedRequest.status,
        phoneNumber: updatedRequest.phoneNumber,
        amount: Number(updatedRequest.amount),
        accountReference: updatedRequest.accountReference,
        initiatedAt: updatedRequest.initiatedAt,
        wsToken,
      };
    } catch (error) {
      // Persist requestPayload on failure so we have the outgoing request for troubleshooting (e.g. transient network error)
      const requestPayloadFromError = error && typeof error === 'object' && 'requestPayload' in error
        ? (error as { requestPayload?: string }).requestPayload
        : undefined;
      if (requestPayloadFromError && stkPushRequest?.id) {
        try {
          await this.prismaService.mpesaStkPushRequest.update({
            where: { id: stkPushRequest.id },
            data: { requestPayload: requestPayloadFromError },
          });
        } catch (updateErr) {
          this.logger.warn(
            JSON.stringify({
              event: 'STK_PUSH_REQUEST_PAYLOAD_UPDATE_FAILED',
              correlationId,
              stkPushRequestId: stkPushRequest.id,
              error: updateErr instanceof Error ? updateErr.message : String(updateErr),
              timestamp: new Date().toISOString(),
            })
          );
        }
      }

      // If error is ValidationException, rethrow it
      if (error instanceof ValidationException) {
        throw error;
      }

      // Enhanced error logging with full context
      const errorType = error instanceof ValidationException
        ? 'VALIDATION_ERROR'
        : error instanceof Error && error.name === 'PrismaClientKnownRequestError'
        ? 'DATABASE_ERROR'
        : error instanceof Error
        ? error.constructor.name
        : 'UNKNOWN_ERROR';

      this.logger.error(
        JSON.stringify({
          event: 'STK_PUSH_INITIATION_ERROR',
          correlationId,
          errorType,
          error: error instanceof Error ? error.message : 'Unknown error',
          stack: error instanceof Error ? error.stack : undefined,
          transactionDetails: {
            phoneNumber: dto.phoneNumber,
            amount: dto.amount,
            accountReference: dto.accountReference,
          },
          requestPayload: dto,
          timestamp: new Date().toISOString(),
        })
      );

      Sentry.captureException(error, {
        tags: {
          service: 'MpesaStkPushService',
          operation: 'initiateStkPush',
          correlationId,
        },
        extra: {
          dto,
          userId,
        },
      });

      throw error;
    }
  }

  /**
   * Handle STK Push callback from M-Pesa
   *
   * Updates STK Push request status and creates payment records if completed.
   * Always returns success (ResultCode: 0) to prevent M-Pesa retries.
   *
   * @param payload - STK Push callback payload from M-Pesa
   * @param correlationId - Correlation ID for logging
   * @returns Success response to M-Pesa
   */
  async handleStkPushCallback(
    payload: StkPushCallbackDto,
    correlationId: string
  ): Promise<MpesaCallbackResponseDto> {
    try {
      const stkCallback = payload.Body.stkCallback;
      const checkoutRequestId = stkCallback.CheckoutRequestID;

      this.logger.log(
        JSON.stringify({
          event: 'STK_PUSH_CALLBACK_RECEIVED',
          correlationId,
          checkoutRequestId,
          merchantRequestId: stkCallback.MerchantRequestID,
          resultCode: stkCallback.ResultCode,
          timestamp: new Date().toISOString(),
        })
      );

      // Find STK Push request by checkoutRequestId
      const stkPushRequest = await this.prismaService.mpesaStkPushRequest.findUnique({
        where: {
          checkoutRequestId,
        },
      });

      if (!stkPushRequest) {
        this.logger.warn(
          JSON.stringify({
            event: 'STK_PUSH_CALLBACK_NOT_FOUND',
            correlationId,
            checkoutRequestId,
            message: 'STK Push request not found for callback',
            timestamp: new Date().toISOString(),
          })
        );

        // Return success to M-Pesa even if request not found
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }

      // Idempotency check: Skip if already processed AND payment records exist
      if (stkPushRequest.status !== MpesaStkPushStatus.PENDING) {
        // Check if payment records with real receipt exist
        const metadata = stkCallback.CallbackMetadata?.Item ?? [];
        const mpesaReceiptNumber = metadata.find((item) => item.Name === 'MpesaReceiptNumber')?.Value;

        if (mpesaReceiptNumber) {
          const existingPayment = await this.prismaService.policyPayment.findFirst({
            where: {
              transactionReference: mpesaReceiptNumber,
              detachedAt: null,
            },
          });

          if (existingPayment) {
            this.logger.log(
              JSON.stringify({
                event: 'STK_PUSH_CALLBACK_ALREADY_PROCESSED',
                correlationId,
                checkoutRequestId,
                currentStatus: stkPushRequest.status,
                transactionReference: mpesaReceiptNumber,
                message: 'Callback already processed with real receipt - skipping',
                timestamp: new Date().toISOString(),
              })
            );
            return { ResultCode: 0, ResultDesc: 'Accepted' };
          }
        }

        // Status is not PENDING but no real receipt exists
        // This means query processed it - continue to update with real receipt
        this.logger.log(
          JSON.stringify({
            event: 'STK_PUSH_CALLBACK_AFTER_QUERY',
            correlationId,
            checkoutRequestId,
            currentStatus: stkPushRequest.status,
            message: 'Callback received after query processing - will update with real receipt',
            timestamp: new Date().toISOString(),
          })
        );
      }

      // Store callback response for audit (all responses: success, timeout, cancelled, etc.)
      await this.prismaService.mpesaStkPushCallbackResponse.create({
        data: {
          mpesaStkPushRequestId: stkPushRequest.id,
          resultCode: stkCallback.ResultCode,
          resultDesc: stkCallback.ResultDesc,
          callbackMetadata: stkCallback.CallbackMetadata
            ? JSON.stringify(stkCallback.CallbackMetadata)
            : null,
        },
      });

      // Determine status based on ResultCode
      let newStatus: MpesaStkPushStatus;

      if (stkCallback.ResultCode === 0) {
        newStatus = MpesaStkPushStatus.COMPLETED;
      } else {
        // Map error code for logging purposes (not thrown, just logged)
        const errorInfo = this.mpesaErrorMapper.mapResultCode(
          stkCallback.ResultCode,
          stkCallback.ResultDesc || '',
          'STK_PUSH'
        );

        if (stkCallback.ResultDesc?.toLowerCase().includes('cancelled')) {
          newStatus = MpesaStkPushStatus.CANCELLED;
        } else {
          newStatus = MpesaStkPushStatus.FAILED;
        }

        // Log mapped error information for better debugging
        this.logger.log(
          JSON.stringify({
            event: 'STK_PUSH_CALLBACK_ERROR_MAPPED',
            correlationId,
            checkoutRequestId,
            resultCode: stkCallback.ResultCode,
            resultDesc: stkCallback.ResultDesc,
            errorCode: errorInfo.code,
            userMessage: errorInfo.userMessage,
            retryable: errorInfo.context.retryable,
            timestamp: new Date().toISOString(),
          })
        );
      }

      // Update STK Push request status (latest status from callbacks)
      const updatedRequest = await this.prismaService.mpesaStkPushRequest.update({
        where: { id: stkPushRequest.id },
        data: {
          status: newStatus,
          resultCode: String(stkCallback.ResultCode),
          resultDesc: stkCallback.ResultDesc,
          completedAt: newStatus === MpesaStkPushStatus.COMPLETED ? new Date() : null,
          nextQueryAt: null, // Stop further queries since callback received
        },
      });

      // Success logging with key details
      this.logger.log(
        JSON.stringify({
          event: 'STK_PUSH_STATUS_UPDATED',
          correlationId,
          stkPushRequestId: updatedRequest.id,
          checkoutRequestId,
          status: newStatus,
          resultCode: stkCallback.ResultCode,
          resultDesc: stkCallback.ResultDesc,
          keyDetails: {
            phoneNumber: updatedRequest.phoneNumber,
            amount: Number(updatedRequest.amount),
            accountReference: updatedRequest.accountReference,
          },
          timestamp: new Date().toISOString(),
        })
      );

      // Metric: STK Push requests completed (only for COMPLETED status)
      if (newStatus === MpesaStkPushStatus.COMPLETED) {
        this.logger.log(
          JSON.stringify({
            event: 'METRIC_STK_PUSH_COMPLETED',
            metricType: 'counter',
            metricName: 'stk_push_requests_completed',
            value: 1,
            correlationId,
            timestamp: new Date().toISOString(),
          })
        );
      }

      // Emit WebSocket event for real-time UI updates
      const statusUpdate: PaymentStatusUpdate = {
        stkPushRequestId: updatedRequest.id,
        status: newStatus,
        resultCode: String(stkCallback.ResultCode),
        resultDesc: stkCallback.ResultDesc,
        timestamp: new Date().toISOString(),
        message: this.getStatusMessage(newStatus, stkCallback.ResultDesc),
      };
      this.paymentStatusGateway.emitPaymentStatusUpdate(statusUpdate);

      // Only create payment records if status is COMPLETED (ResultCode === 0)
      // For failed/timeout/cancelled, we don't create payment records
      if (newStatus === MpesaStkPushStatus.COMPLETED) {
        await this.createPaymentRecordsFromStkPushCallback(
          {
            id: updatedRequest.id,
            phoneNumber: updatedRequest.phoneNumber,
            amount: Number(updatedRequest.amount), // Convert Decimal to number
            accountReference: updatedRequest.accountReference,
            transactionDesc: updatedRequest.transactionDesc,
          },
          stkCallback,
          correlationId
        );
      }

      return { ResultCode: 0, ResultDesc: 'Accepted' };
    } catch (error) {
      // Always return success to M-Pesa, but log error internally
      const errorType = error instanceof ValidationException
        ? 'VALIDATION_ERROR'
        : error instanceof Error && error.name === 'PrismaClientKnownRequestError'
        ? 'DATABASE_ERROR'
        : error instanceof Error
        ? error.constructor.name
        : 'UNKNOWN_ERROR';

      // Enhanced error logging with full context
      this.logger.error(
        JSON.stringify({
          event: 'STK_PUSH_CALLBACK_ERROR',
          correlationId,
          errorType,
          error: error instanceof Error ? error.message : 'Unknown error',
          stack: error instanceof Error ? error.stack : undefined,
          transactionDetails: {
            checkoutRequestId: payload?.Body?.stkCallback?.CheckoutRequestID,
            merchantRequestId: payload?.Body?.stkCallback?.MerchantRequestID,
            resultCode: payload?.Body?.stkCallback?.ResultCode,
          },
          requestPayload: payload,
          responsePayload: { ResultCode: 0, ResultDesc: 'Accepted' }, // Always return success to M-Pesa
          timestamp: new Date().toISOString(),
        })
      );

      Sentry.captureException(error, {
        tags: {
          service: 'MpesaStkPushService',
          operation: 'handleStkPushCallback',
          correlationId,
        },
        extra: {
          payload,
        },
      });

      // Return success to prevent M-Pesa retries
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }
  }

  /**
   * Create payment records from STK Push callback
   *
   * Creates records in both MpesaPaymentReportItem and policy_payments when STK Push is completed.
   * Handles idempotency (checks if records already exist - IPN may have arrived first).
   */
  private async createPaymentRecordsFromStkPushCallback(
    stkPushRequest: {
      id: string;
      phoneNumber: string;
      amount: number;
      accountReference: string;
      transactionDesc: string | null;
    },
    stkCallback: {
      ResultCode: number;
      CallbackMetadata?: {
        Item?: Array<{
          Name: string;
          Value?: string;
        }>;
      };
    },
    correlationId: string
  ): Promise<void> {
    // Extract transaction details from callback metadata
    const metadata = stkCallback.CallbackMetadata?.Item ?? [];
    const mpesaReceiptNumber = metadata.find((item) => item.Name === 'MpesaReceiptNumber')?.Value;
    const transactionDate = metadata.find((item) => item.Name === 'TransactionDate')?.Value;
    const phoneNumber = metadata.find((item) => item.Name === 'PhoneNumber')?.Value;

    if (!mpesaReceiptNumber) {
      this.logger.warn(
        JSON.stringify({
          event: 'STK_PUSH_CALLBACK_MISSING_RECEIPT',
          correlationId,
          stkPushRequestId: stkPushRequest.id,
          message: 'MpesaReceiptNumber not found in callback metadata',
          timestamp: new Date().toISOString(),
        })
      );
      return;
    }

    // Check if payment records already exist (IPN may have arrived first)
    const existingPolicyPayment = await this.prismaService.policyPayment.findFirst({
      where: {
        transactionReference: mpesaReceiptNumber,
        detachedAt: null,
      },
    });

    const existingIpnRecord = await this.prismaService.mpesaPaymentReportItem.findFirst({
      where: {
        transactionReference: mpesaReceiptNumber,
        source: MpesaPaymentSource.IPN,
      },
    });

    // If both records exist, skip creation (idempotent)
    if (existingPolicyPayment && existingIpnRecord) {
      this.logger.log(
        JSON.stringify({
          event: 'STK_PUSH_PAYMENT_RECORDS_EXIST',
          correlationId,
          stkPushRequestId: stkPushRequest.id,
          transactionReference: mpesaReceiptNumber,
          message: 'Payment records already exist (IPN arrived first)',
          timestamp: new Date().toISOString(),
        })
      );

      // Link STK Push request to existing IPN record if not already linked
      if (!existingIpnRecord.mpesaStkPushRequestId) {
        await this.prismaService.mpesaPaymentReportItem.update({
          where: { id: existingIpnRecord.id },
          data: {
            mpesaStkPushRequestId: stkPushRequest.id,
          },
        });
      }

      await markReportItemsMappedIfPaymentExists(this.prismaService, mpesaReceiptNumber);
      return;
    }

    // Check for query-pending payment to update
    const queryPendingPayment = await this.prismaService.policyPayment.findFirst({
      where: {
        transactionReference: `QUERY-PENDING-${stkPushRequest.id}`,
        paymentStatus: 'COMPLETED_PENDING_RECEIPT',
        detachedAt: null,
      },
    });

    if (queryPendingPayment) {
      // Parse transaction date for accurate timestamp
      let transactionTime = new Date();
      if (transactionDate && transactionDate.length === 14) {
        const year = parseInt(transactionDate.substring(0, 4), 10);
        const month = parseInt(transactionDate.substring(4, 6), 10) - 1;
        const day = parseInt(transactionDate.substring(6, 8), 10);
        const hours = parseInt(transactionDate.substring(8, 10), 10);
        const minutes = parseInt(transactionDate.substring(10, 12), 10);
        const seconds = parseInt(transactionDate.substring(12, 14), 10);
        transactionTime = new Date(Date.UTC(year, month, day, hours, minutes, seconds));
      }

      // Update query-pending payment with real receipt
      await this.prismaService.policyPayment.update({
        where: { id: queryPendingPayment.id },
        data: {
          transactionReference: mpesaReceiptNumber,
          accountNumber: phoneNumber ?? stkPushRequest.phoneNumber,
          actualPaymentDate: transactionTime,
          paymentStatus: 'COMPLETED',
          paymentMessageBlob: JSON.stringify({
            ...JSON.parse(queryPendingPayment.paymentMessageBlob ?? '{}'),
            updatedFromCallback: true,
            callbackReceivedAt: new Date().toISOString(),
          }),
        },
      });

      // Update IPN record
      const queryIpnRecord = await this.prismaService.mpesaPaymentReportItem.findFirst({
        where: {
          transactionReference: `QUERY-PENDING-${stkPushRequest.id}`,
          source: 'QUERY',
        },
      });

      if (queryIpnRecord) {
        await this.prismaService.mpesaPaymentReportItem.update({
          where: { id: queryIpnRecord.id },
          data: {
            transactionReference: mpesaReceiptNumber,
            source: 'IPN',
            msisdn: phoneNumber ?? stkPushRequest.phoneNumber,
            completionTime: transactionTime,
            initiationTime: transactionTime,
          },
        });
      }

      this.logger.log(
        JSON.stringify({
          event: 'QUERY_PENDING_PAYMENT_UPDATED_WITH_RECEIPT',
          correlationId,
          stkPushRequestId: stkPushRequest.id,
          policyPaymentId: queryPendingPayment.id,
          originalReference: `QUERY-PENDING-${stkPushRequest.id}`,
          newReference: mpesaReceiptNumber,
          message: 'Query-pending payment updated with real M-Pesa receipt',
          timestamp: new Date().toISOString(),
        })
      );

      await markReportItemsMappedIfPaymentExists(this.prismaService, mpesaReceiptNumber);
      return;
    }

    // Parse transaction date (format: YYYYMMDDHHmmss) - ensure UTC
    let transactionTime = new Date();
    if (transactionDate && transactionDate.length === 14) {
      const year = parseInt(transactionDate.substring(0, 4), 10);
      const month = parseInt(transactionDate.substring(4, 6), 10) - 1;
      const day = parseInt(transactionDate.substring(6, 8), 10);
      const hours = parseInt(transactionDate.substring(8, 10), 10);
      const minutes = parseInt(transactionDate.substring(10, 12), 10);
      const seconds = parseInt(transactionDate.substring(12, 14), 10);
      // Use Date.UTC to ensure UTC time (M-Pesa timestamps are in EAT, but we store in UTC)
      transactionTime = new Date(Date.UTC(year, month, day, hours, minutes, seconds));
    }

    // Create MpesaPaymentReportItem record (only for successful payments)
    await this.prismaService.mpesaPaymentReportItem.create({
      data: {
        mpesaPaymentReportUploadId: null, // STK Push records don't have upload ID
        transactionReference: mpesaReceiptNumber,
        completionTime: transactionTime, // Already in UTC
        initiationTime: transactionTime, // Already in UTC
        paymentDetails: 'STK Push Payment',
        transactionStatus: 'Completed',
        paidIn: stkPushRequest.amount,
        withdrawn: 0,
        accountBalance: 0, // Not available in STK Push callback
        balanceConfirmed: null,
        reasonType: 'PayBill_STK', // STK Push is always PayBill_STK
        otherPartyInfo: null,
        linkedTransactionId: null,
        accountNumber: stkPushRequest.accountReference,
        source: MpesaPaymentSource.IPN, // STK Push creates IPN-sourced records
        msisdn: phoneNumber ?? stkPushRequest.phoneNumber,
        mpesaStkPushRequestId: stkPushRequest.id,
      },
    });

    // Find policy by account reference (including status for activation check)
    const policy = await this.prismaService.policy.findFirst({
      where: {
        paymentAcNumber: stkPushRequest.accountReference,
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (policy) {
      let policyPaymentId: number | null = null;
      // Check if policy payment already exists with real transaction reference
      // (This handles the case where IPN arrived first and created/updated the payment)
      if (!existingPolicyPayment) {
        // Check for placeholder payment (transactionReference starts with "PENDING-STK-")
        const placeholderPayment = await this.prismaService.policyPayment.findFirst({
          where: {
            policyId: policy.id,
            transactionReference: {
              startsWith: 'PENDING-STK-',
            },
            detachedAt: null,
            // Only update if actualPaymentDate is null (payment hasn't completed yet)
            actualPaymentDate: null,
          },
        });

        if (placeholderPayment) {
          // Update placeholder payment with real transaction reference and payment data
          await this.prismaService.policyPayment.update({
            where: { id: placeholderPayment.id },
            data: {
              transactionReference: mpesaReceiptNumber, // Update with real transaction reference
              amount: stkPushRequest.amount,
              accountNumber: phoneNumber ?? stkPushRequest.phoneNumber,
              details: stkPushRequest.transactionDesc ?? 'STK Push payment',
              expectedPaymentDate: transactionTime, // Already in UTC
              actualPaymentDate: transactionTime, // Mark as paid (already in UTC)
              paymentStatus: 'COMPLETED',
              paymentMessageBlob: JSON.stringify({
                source: 'STK_PUSH',
                checkoutRequestId: stkPushRequest.id,
                originalPlaceholderRef: placeholderPayment.transactionReference, // Keep record of original placeholder
              }),
            },
          });
          policyPaymentId = placeholderPayment.id;

          this.logger.log(
            JSON.stringify({
              event: 'STK_PUSH_PLACEHOLDER_PAYMENT_UPDATED',
              correlationId,
              stkPushRequestId: stkPushRequest.id,
              policyId: policy.id,
              placeholderPaymentId: placeholderPayment.id,
              originalPlaceholderRef: placeholderPayment.transactionReference,
              transactionReference: mpesaReceiptNumber,
              message: 'Placeholder payment updated with real transaction reference from STK push callback',
              timestamp: new Date().toISOString(),
            })
          );
        } else {
          // No placeholder payment found - create new payment record
          const createdPayment = await this.prismaService.policyPayment.create({
            data: {
              policyId: policy.id,
              paymentType: 'MPESA',
              transactionReference: mpesaReceiptNumber,
              amount: stkPushRequest.amount,
              accountNumber: phoneNumber ?? stkPushRequest.phoneNumber,
              details: stkPushRequest.transactionDesc ?? 'STK Push payment',
              expectedPaymentDate: transactionTime, // Already in UTC
              actualPaymentDate: transactionTime, // Already in UTC
              paymentStatus: 'COMPLETED',
              paymentMessageBlob: JSON.stringify({
                source: 'STK_PUSH',
                checkoutRequestId: stkPushRequest.id,
              }),
            },
          });
          policyPaymentId = createdPayment.id;

          this.logger.log(
            JSON.stringify({
              event: 'STK_PUSH_POLICY_PAYMENT_CREATED',
              correlationId,
              stkPushRequestId: stkPushRequest.id,
              policyId: policy.id,
              transactionReference: mpesaReceiptNumber,
              message: 'New policy payment record created (no placeholder found)',
              timestamp: new Date().toISOString(),
            })
          );
        }

        if (policyPaymentId != null) {
          await this.finalizeMatchedPolicyPaymentSms(policy, policyPaymentId, correlationId);
        }
      }
    } else {
      this.logger.warn(
        JSON.stringify({
          event: 'STK_PUSH_POLICY_NOT_FOUND',
          correlationId,
          stkPushRequestId: stkPushRequest.id,
          accountReference: stkPushRequest.accountReference,
          message: 'Policy not found for account reference - policy payment not created',
          timestamp: new Date().toISOString(),
        })
      );
    }

    await markReportItemsMappedIfPaymentExists(this.prismaService, mpesaReceiptNumber);

    this.logger.log(
      JSON.stringify({
        event: 'STK_PUSH_PAYMENT_RECORDS_CREATED',
        correlationId,
        stkPushRequestId: stkPushRequest.id,
        transactionReference: mpesaReceiptNumber,
        timestamp: new Date().toISOString(),
      })
    );
  }

  /**
   * Create payment records from STK Push query result
   *
   * Used when query API confirms payment success but callback hasn't arrived yet.
   * Creates records with QUERY-PENDING-* transaction reference that will be updated
   * when the actual callback arrives with the real M-Pesa receipt number.
   */
  private async createPaymentRecordsFromQuery(
    stkPushRequest: {
      id: string;
      phoneNumber: string;
      amount: number;
      accountReference: string;
      transactionDesc: string | null;
    },
    correlationId: string
  ): Promise<void> {
    const transactionTime = new Date();
    const queryPendingReference = `QUERY-PENDING-${stkPushRequest.id}`;

    // Create MpesaPaymentReportItem record with QUERY source
    await this.prismaService.mpesaPaymentReportItem.create({
      data: {
        mpesaPaymentReportUploadId: null,
        transactionReference: queryPendingReference,
        completionTime: transactionTime,
        initiationTime: transactionTime,
        paymentDetails: 'STK Push Payment (Query confirmed)',
        transactionStatus: 'Completed',
        paidIn: stkPushRequest.amount,
        withdrawn: 0,
        accountBalance: 0,
        balanceConfirmed: null,
        reasonType: 'PayBill_STK',
        otherPartyInfo: null,
        linkedTransactionId: null,
        accountNumber: stkPushRequest.accountReference,
        source: 'QUERY',
        msisdn: stkPushRequest.phoneNumber,
        mpesaStkPushRequestId: stkPushRequest.id,
      },
    });

    // Find policy
    const policy = await this.prismaService.policy.findFirst({
      where: {
        paymentAcNumber: stkPushRequest.accountReference,
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (policy) {
      let policyPaymentId: number | null = null;
      // Find placeholder payment
      const placeholderPayment = await this.prismaService.policyPayment.findFirst({
        where: {
          policyId: policy.id,
          transactionReference: {
            startsWith: 'PENDING-STK-',
          },
          actualPaymentDate: null,
          detachedAt: null,
        },
      });

      if (placeholderPayment) {
        // Update placeholder with query-pending reference
        await this.prismaService.policyPayment.update({
          where: { id: placeholderPayment.id },
          data: {
            transactionReference: queryPendingReference,
            amount: stkPushRequest.amount,
            accountNumber: stkPushRequest.phoneNumber,
            details: stkPushRequest.transactionDesc ?? 'STK Push payment (query confirmed)',
            expectedPaymentDate: transactionTime,
            actualPaymentDate: transactionTime,
            paymentStatus: 'COMPLETED_PENDING_RECEIPT',
            paymentMessageBlob: JSON.stringify({
              source: 'QUERY',
              stkPushRequestId: stkPushRequest.id,
              originalPlaceholderRef: placeholderPayment.transactionReference,
            }),
          },
        });
        policyPaymentId = placeholderPayment.id;

        this.logger.log(
          JSON.stringify({
            event: 'QUERY_PLACEHOLDER_PAYMENT_UPDATED',
            correlationId,
            stkPushRequestId: stkPushRequest.id,
            policyId: policy.id,
            placeholderPaymentId: placeholderPayment.id,
            originalPlaceholderRef: placeholderPayment.transactionReference,
            transactionReference: queryPendingReference,
            message: 'Placeholder payment updated with query-pending reference',
            timestamp: new Date().toISOString(),
          })
        );
      } else {
        // No placeholder - create new payment
        const createdPayment = await this.prismaService.policyPayment.create({
          data: {
            policyId: policy.id,
            paymentType: 'MPESA',
            transactionReference: queryPendingReference,
            amount: stkPushRequest.amount,
            accountNumber: stkPushRequest.phoneNumber,
            details: stkPushRequest.transactionDesc ?? 'STK Push payment (query confirmed)',
            expectedPaymentDate: transactionTime,
            actualPaymentDate: transactionTime,
            paymentStatus: 'COMPLETED_PENDING_RECEIPT',
            paymentMessageBlob: JSON.stringify({
              source: 'QUERY',
              stkPushRequestId: stkPushRequest.id,
            }),
          },
        });
        policyPaymentId = createdPayment.id;

        this.logger.log(
          JSON.stringify({
            event: 'QUERY_POLICY_PAYMENT_CREATED',
            correlationId,
            stkPushRequestId: stkPushRequest.id,
            policyId: policy.id,
            transactionReference: queryPendingReference,
            message: 'New policy payment created from query (no placeholder found)',
            timestamp: new Date().toISOString(),
          })
        );
      }

      if (policyPaymentId != null) {
        await this.finalizeMatchedPolicyPaymentSms(policy, policyPaymentId, correlationId);
      }
    } else {
      this.logger.warn(
        JSON.stringify({
          event: 'QUERY_POLICY_NOT_FOUND',
          correlationId,
          stkPushRequestId: stkPushRequest.id,
          accountReference: stkPushRequest.accountReference,
          message: 'Policy not found for account reference',
          timestamp: new Date().toISOString(),
        })
      );
    }
  }

  /**
   * Query M-Pesa for pending STK Push request statuses
   *
   * Runs periodically to check status of PENDING requests that need querying.
   * Updates request status based on M-Pesa response and processes completed transactions.
   * Includes execution lock to prevent concurrent runs.
   *
   * @param correlationId - Correlation ID for logging
   */
  private isQueryJobRunning = false;

  async queryStkPushRequests(correlationId?: string): Promise<{ queriedCount: number; requestIds: string[] }> {
    const cid = correlationId ?? `query-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

    // Prevent concurrent execution
    if (this.isQueryJobRunning) {
      this.logger.warn(
        JSON.stringify({
          event: 'STK_PUSH_QUERY_JOB_SKIPPED',
          correlationId: cid,
          reason: 'Previous execution still running',
          timestamp: new Date().toISOString(),
        })
      );
      return { queriedCount: 0, requestIds: [] };
    }

    try {
      this.isQueryJobRunning = true;

      const now = new Date();
      const maxQueryAttempts = this.configService.mpesa.stkPushMaxQueryAttempts;

      // Find pending requests that need querying (limit to 100 per run)
      const pendingRequests = await this.prismaService.mpesaStkPushRequest.findMany({
        where: {
          status: MpesaStkPushStatus.PENDING,
          nextQueryAt: { lte: now },
          queryAttemptCount: { lt: maxQueryAttempts },
        },
        take: 100, // Batch size limit
        orderBy: { nextQueryAt: 'asc' }, // Oldest first
      });

      if (pendingRequests.length === 0) {
        return { queriedCount: 0, requestIds: [] };
      }

      this.logger.log(
        JSON.stringify({
          event: 'STK_PUSH_QUERY_JOB_STARTED',
          correlationId: cid,
          pendingCount: pendingRequests.length,
          timestamp: new Date().toISOString(),
        })
      );

      const queriedIds: string[] = [];

      for (const request of pendingRequests) {
        try {
          // Query M-Pesa for status
          const queryResponse = await this.mpesaDarajaApiService.queryStkPushStatus(
            request.checkoutRequestId!,
            cid
          );

          // Increment query attempt count and update last query time
          const newAttemptCount = request.queryAttemptCount + 1;
          const retryDelaySeconds = this.configService.mpesa.stkPushQueryRetryDelaySeconds;
          const nextQueryTime = newAttemptCount < maxQueryAttempts
            ? new Date(Date.now() + retryDelaySeconds * 1000)
            : null;

          // Map ResultCode to status
          let newStatus: MpesaStkPushStatus = MpesaStkPushStatus.PENDING;
          if (queryResponse.ResultCode === '0') {
            newStatus = MpesaStkPushStatus.COMPLETED;
          } else if (queryResponse.ResultDesc?.toLowerCase().includes('cancelled')) {
            newStatus = MpesaStkPushStatus.CANCELLED;
          } else if (queryResponse.ResultCode !== '0') {
            newStatus = MpesaStkPushStatus.FAILED;
          }

          // Update request with query results
          await this.prismaService.mpesaStkPushRequest.update({
            where: { id: request.id },
            data: {
              status: newStatus,
              resultCode: queryResponse.ResultCode,
              resultDesc: queryResponse.ResultDesc,
              queryAttemptCount: newAttemptCount,
              lastQueryAt: now,
              nextQueryAt: newStatus === MpesaStkPushStatus.PENDING ? nextQueryTime : null,
              completedAt: newStatus === MpesaStkPushStatus.COMPLETED ? new Date() : null,
            },
          });

          this.logger.log(
            JSON.stringify({
              event: 'STK_PUSH_QUERY_RESULT',
              correlationId: cid,
              stkPushRequestId: request.id,
              checkoutRequestId: request.checkoutRequestId,
              resultCode: queryResponse.ResultCode,
              resultDesc: queryResponse.ResultDesc,
              newStatus,
              queryAttemptCount: newAttemptCount,
              nextQueryAt: nextQueryTime?.toISOString() ?? null,
              timestamp: new Date().toISOString(),
            })
          );

          // Emit WebSocket event if status changed from PENDING
          if (newStatus !== MpesaStkPushStatus.PENDING) {
            const statusUpdate: PaymentStatusUpdate = {
              stkPushRequestId: request.id,
              status: newStatus,
              resultCode: queryResponse.ResultCode,
              resultDesc: queryResponse.ResultDesc,
              timestamp: new Date().toISOString(),
              message: this.getStatusMessage(newStatus, queryResponse.ResultDesc),
            };
            this.paymentStatusGateway.emitPaymentStatusUpdate(statusUpdate);
          }

          // If completed, process payment with query-based placeholder
          if (newStatus === MpesaStkPushStatus.COMPLETED) {
            await this.createPaymentRecordsFromQuery(
              {
                id: request.id,
                phoneNumber: request.phoneNumber,
                amount: Number(request.amount),
                accountReference: request.accountReference,
                transactionDesc: request.transactionDesc,
              },
              cid
            );

            this.logger.log(
              JSON.stringify({
                event: 'STK_PUSH_QUERY_PAYMENT_PROCESSED',
                correlationId: cid,
                stkPushRequestId: request.id,
                checkoutRequestId: request.checkoutRequestId,
                message: 'Payment processed from query result',
                timestamp: new Date().toISOString(),
              })
            );
          }

          queriedIds.push(request.id);
        } catch (error) {
          this.logger.error(
            JSON.stringify({
              event: 'STK_PUSH_QUERY_ERROR',
              correlationId: cid,
              stkPushRequestId: request.id,
              checkoutRequestId: request.checkoutRequestId,
              error: error instanceof Error ? error.message : String(error),
              timestamp: new Date().toISOString(),
            })
          );

          // Increment attempt count even on error
          await this.prismaService.mpesaStkPushRequest.update({
            where: { id: request.id },
            data: {
              queryAttemptCount: request.queryAttemptCount + 1,
              lastQueryAt: now,
            },
          });
        }
      }

      this.logger.log(
        JSON.stringify({
          event: 'STK_PUSH_QUERY_JOB_COMPLETED',
          correlationId: cid,
          queriedCount: queriedIds.length,
          timestamp: new Date().toISOString(),
        })
      );

      return { queriedCount: queriedIds.length, requestIds: queriedIds };
    } finally {
      this.isQueryJobRunning = false;
    }
  }

  /**
   * Mark PENDING STK Push requests older than timeout as EXPIRED (T042).
   * Uses UTC for all time calculations.
   */
  async markExpiredStkPushRequests(
    correlationId?: string
  ): Promise<{ expiredCount: number; expiredRequestIds: string[] }> {
    const cid = correlationId ?? `expiry-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const timeoutMinutes = this.configService.mpesa.stkPushTimeoutMinutes;
    const cutoff = new Date();
    cutoff.setUTCMinutes(cutoff.getUTCMinutes() - timeoutMinutes);

    const maxQueryAttempts = this.configService.mpesa.stkPushMaxQueryAttempts;

    const expired = await this.prismaService.mpesaStkPushRequest.findMany({
      where: {
        status: MpesaStkPushStatus.PENDING,
        initiatedAt: { lt: cutoff },
        OR: [
          { nextQueryAt: null }, // Queries exhausted
          { queryAttemptCount: { gte: maxQueryAttempts } }, // Max attempts reached
        ],
      },
      select: { id: true, initiatedAt: true, queryAttemptCount: true },
    });

    const ids = expired.map((r) => r.id);
    if (ids.length > 0) {
      await this.prismaService.mpesaStkPushRequest.updateMany({
        where: { id: { in: ids } },
        data: { status: MpesaStkPushStatus.EXPIRED },
      });
      for (const r of expired) {
        this.logger.log(
          JSON.stringify({
            event: 'STK_PUSH_EXPIRED',
            correlationId: cid,
            stkPushRequestId: r.id,
            initiatedAt: r.initiatedAt.toISOString(),
            reason: 'system_timeout',
            timeoutMinutes,
            timestamp: new Date().toISOString(),
          })
        );

        // Emit WebSocket event for expired request
        const statusUpdate: PaymentStatusUpdate = {
          stkPushRequestId: r.id,
          status: MpesaStkPushStatus.EXPIRED,
          timestamp: new Date().toISOString(),
          message: this.getStatusMessage(MpesaStkPushStatus.EXPIRED),
        };
        this.paymentStatusGateway.emitPaymentStatusUpdate(statusUpdate);
      }
      this.logger.log(
        JSON.stringify({
          event: 'METRIC_STK_PUSH_EXPIRED',
          metricType: 'counter',
          metricName: 'stk_push_requests_expired',
          value: ids.length,
          correlationId: cid,
          timestamp: new Date().toISOString(),
        })
      );
    }

    return { expiredCount: ids.length, expiredRequestIds: ids };
  }

  /**
   * Check for COMPLETED STK Push requests with no IPN linked within 24h (T043).
   * Uses UTC for all time calculations.
   */
  async checkMissingIpn(
    correlationId?: string
  ): Promise<{ missingIpnCount: number; requestIds: string[] }> {
    const cid = correlationId ?? `missing-ipn-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const cutoff = new Date();
    cutoff.setUTCHours(cutoff.getUTCHours() - 24);

    const completedWithoutIpn = await this.prismaService.mpesaStkPushRequest.findMany({
      where: {
        status: MpesaStkPushStatus.COMPLETED,
        completedAt: { lt: cutoff, not: null },
        linkedTransactionId: null,
      },
      select: { id: true, completedAt: true, accountReference: true, amount: true },
    });

    const ids = completedWithoutIpn.map((r) => r.id);
    for (const r of completedWithoutIpn) {
      this.logger.warn(
        JSON.stringify({
          event: 'MISSING_IPN_WARNING',
          correlationId: cid,
          stkPushRequestId: r.id,
          completedAt: r.completedAt?.toISOString(),
          accountReference: r.accountReference,
          amount: Number(r.amount),
          message: 'STK Push COMPLETED but no IPN received within 24 hours',
          timestamp: new Date().toISOString(),
        })
      );
    }
    if (ids.length > 0) {
      this.logger.log(
        JSON.stringify({
          event: 'METRIC_MISSING_IPN',
          metricType: 'counter',
          metricName: 'stk_push_missing_ipn_count',
          value: ids.length,
          correlationId: cid,
          timestamp: new Date().toISOString(),
        })
      );
    }

    return { missingIpnCount: ids.length, requestIds: ids };
  }

  /**
   * Get STK Push request by ID (for verification/debug in dev/staging).
   */
  async getStkPushRequestById(id: string): Promise<{
    id: string;
    status: string;
    initiatedAt: Date;
    completedAt: Date | null;
    accountReference: string;
    phoneNumber: string;
    amount: number;
    linkedTransactionId: string | null;
    checkoutRequestId: string | null;
  } | null> {
    const req = await this.prismaService.mpesaStkPushRequest.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        initiatedAt: true,
        completedAt: true,
        accountReference: true,
        phoneNumber: true,
        amount: true,
        linkedTransactionId: true,
        checkoutRequestId: true,
      },
    });
    if (!req) return null;
    return {
      ...req,
      status: req.status,
      amount: Number(req.amount),
    };
  }

  /**
   * List recently expired STK request IDs (for debug in dev/staging). Returns up to 50.
   */
  async getExpiredRequestIdsForDebug(): Promise<string[]> {
    const cutoff = new Date();
    cutoff.setUTCHours(cutoff.getUTCHours() - 24);
    const list = await this.prismaService.mpesaStkPushRequest.findMany({
      where: { status: MpesaStkPushStatus.EXPIRED, updatedAt: { gte: cutoff } },
      select: { id: true },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });
    return list.map((r) => r.id);
  }

  /**
   * List COMPLETED STK request IDs with no IPN within 24h (for debug in dev/staging).
   */
  async getMissingIpnRequestIdsForDebug(): Promise<string[]> {
    const cutoff = new Date();
    cutoff.setUTCHours(cutoff.getUTCHours() - 24);
    const list = await this.prismaService.mpesaStkPushRequest.findMany({
      where: {
        status: MpesaStkPushStatus.COMPLETED,
        completedAt: { lt: cutoff, not: null },
        linkedTransactionId: null,
      },
      select: { id: true },
    });
    return list.map((r) => r.id);
  }

  private async finalizeMatchedPolicyPaymentSms(
    policy: { id: string; status: string },
    policyPaymentId: number,
    correlationId: string,
  ): Promise<void> {
    const wasPendingActivation = policy.status === 'PENDING_ACTIVATION';
    let activationSucceeded = !wasPendingActivation;

    if (wasPendingActivation) {
      activationSucceeded = false;
      try {
        await this.policyService.activatePolicy(policy.id, correlationId);
        activationSucceeded = true;
      } catch (activationError) {
        this.logger.error(
          JSON.stringify({
            event: 'POLICY_ACTIVATION_FAILED_BEFORE_PAYMENT_SMS',
            correlationId,
            policyId: policy.id,
            policyPaymentId,
            error: activationError instanceof Error ? activationError.message : String(activationError),
            timestamp: new Date().toISOString(),
          }),
        );
      }
    }

    this.paymentMessagingService.notifyMatchedPaymentSmsAsync({
      policyPaymentId,
      wasPendingActivation,
      activationSucceeded,
      correlationId,
    });

    if (!wasPendingActivation || activationSucceeded) {
      this.policyLifecycleService
        .applyPaymentToPolicyLifecycle(policy.id, correlationId)
        .catch((error) => {
          this.logger.warn(
            `[${correlationId}] applyPaymentToPolicyLifecycle failed for policy ${policy.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        });
    }
  }
}

