/// <reference types="multer" />
import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SupabaseService } from './supabase.service';
import { MpesaStatementReasonType, MpesaPaymentSource, PolicyStatus, PaymentStatus, Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';
import { ValidationException } from '../exceptions/validation.exception';
import { ErrorCodes } from '../enums/error-codes.enum';
import { PolicyService } from './policy.service';
import { PolicyLifecycleService } from './policy-lifecycle.service';
import { PaymentMessagingService } from '../modules/messaging/payment-messaging.service';
import { MessagingService } from '../modules/messaging/messaging.service';
import { SystemSettingsService } from '../modules/messaging/settings/system-settings.service';
import { notDetachedPaymentWhere } from '../utils/policy-payment-filters';
import { markReportItemsMappedIfPaymentExists } from '../utils/mpesa-report-item-flags.util';
import { formatSmsAmount } from '../utils/sms-format.util';

/** Result of processing statement items into policy payments */
export interface StatementItemsProcessingResult {
  policyPaymentsCreated: number;
  policyPaymentsSkippedAlreadyExist: number;
  itemsUpdatedAsProcessed: number;
  noPolicyMatch: number;
  noAccountNumber: number;
  zeroOrNegativePaidIn: number;
  processingErrors: number;
}

interface ExcelHeaderData {
  accountHolder: string;
  shortCode?: string;
  account?: string;
  timeFrom: Date;
  timeTo: Date;
  operator?: string;
  reportDate?: Date;
  openingBalance?: number;
  closingBalance?: number;
  availableBalance?: number;
  totalPaidIn?: number;
  totalWithdrawn?: number;
}

interface ExcelTransactionRow {
  transactionReference: string;
  completionTime: Date;
  initiationTime: Date;
  paymentDetails?: string;
  transactionStatus?: string;
  paidIn: number;
  withdrawn: number;
  accountBalance: number;
  balanceConfirmed?: string;
  reasonType: string;
  otherPartyInfo?: string;
  linkedTransactionId?: string;
  accountNumber?: string;
}

type WorksheetCell = string | number | Date | null;
type WorksheetRow = WorksheetCell[];

/**
 * MPESA Payments Service
 *
 * Handles MPESA payment statement uploads, Excel parsing, and database operations
 */
@Injectable()
export class MpesaPaymentsService {
  private readonly logger = new Logger(MpesaPaymentsService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly supabaseService: SupabaseService,
    private readonly policyService: PolicyService,
    private readonly paymentMessagingService: PaymentMessagingService,
    private readonly policyLifecycleService: PolicyLifecycleService,
    private readonly messagingService: MessagingService,
    private readonly systemSettings: SystemSettingsService,
  ) {}

  /**
   * Determine if we should use Supabase Storage based on environment
   */
  private shouldUseSupabaseStorage(): boolean {
    const nodeEnv = process.env.NODE_ENV;
    return nodeEnv === 'staging' || nodeEnv === 'production';
  }

  /**
   * Store file in appropriate storage (Supabase Storage or local filesystem)
   */
  async storeFile(
    file: Express.Multer.File,
    userId: string,
    correlationId: string
  ): Promise<string> {
    this.logger.log(`[${correlationId}] Storing file: ${file.originalname}`);

    const timestamp = Date.now();
    const fileExtension = file.originalname.split('.').pop()?.toLowerCase() ?? 'xlsx';
    const baseFileName = file.originalname.replace(/\.[^/.]+$/, ''); // Remove extension
    const timestampedFileName = `${baseFileName}_${timestamp}.${fileExtension}`;

    if (this.shouldUseSupabaseStorage()) {
      // Use Supabase Storage for staging/production
      const supabase = this.supabaseService.getClient();
      const storagePath = `statements/${userId}/${timestampedFileName}`;

      const { error: uploadError } = await supabase.storage
        .from('mpesa_statements')
        .upload(storagePath, file.buffer, {
          contentType:
            file.mimetype ?? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          upsert: false, // Don't overwrite - we've already added timestamp
        });

      if (uploadError) {
        this.logger.error(`[${correlationId}] Supabase Storage upload error: ${uploadError.message}`);
        throw new BadRequestException(`Failed to upload to storage: ${uploadError.message}`);
      }

      this.logger.log(`[${correlationId}] File stored in Supabase Storage: ${storagePath}`);
      return storagePath; // Return the storage path
    } else {
      // Use filesystem storage for development
      const directoryPath = join(process.cwd(), 'storage', 'mpesa_statements', userId);

      // Create directory if it doesn't exist
      if (!existsSync(directoryPath)) {
        await mkdir(directoryPath, { recursive: true });
      }

      const filePath = join(directoryPath, timestampedFileName);
      await writeFile(filePath, file.buffer);

      this.logger.log(`[${correlationId}] File stored locally: ${filePath}`);
      return `mpesa_statements/${userId}/${timestampedFileName}`; // Return relative path
    }
  }

  /**
   * Convert worksheet cell value to string
   */
  private cellToString(value: WorksheetCell | undefined): string | undefined {
    if (value === null || value === undefined) {
      return undefined;
    }

    return String(value);
  }

  /**
   * Convert worksheet cell value to a trimmed string, returning undefined for empty result
   */
  private cellToTrimmedString(value: WorksheetCell | undefined): string | undefined {
    const raw = this.cellToString(value);
    if (raw === undefined) {
      return undefined;
    }

    const trimmed = raw.trim();
    return trimmed === '' ? undefined : trimmed;
  }

  /**
   * Map Excel reason type to enum value
   */
  private mapReasonType(reasonType: string): MpesaStatementReasonType {
    const normalized = reasonType.trim();

    if (normalized === 'Pay Utility') return MpesaStatementReasonType.PayBill_STK;
    if (normalized === 'Standing Order Pay Bill') return MpesaStatementReasonType.Ratiba;
    if (normalized === 'Pay Bill Online') return MpesaStatementReasonType.Paybill_MobileApp;
    if (normalized === 'Pay Utility with OD via STK') return MpesaStatementReasonType.PayBill_Fuliza_STK;
    if (normalized === 'Pay Utility with OD Online') return MpesaStatementReasonType.PayBill_Fuliza_Online;
    if (normalized === 'Utility Account to Organization Settlement Account') return MpesaStatementReasonType.Withdrawal;

    return MpesaStatementReasonType.Unmapped;
  }

  /**
   * Find value next to a label in a row using label matching
   */
  private findValueByLabel(rows: WorksheetRow[], rowIndex: number, label: string): string | null {
    const row = rows[rowIndex];
    if (!row) {
      return null;
    }

    for (let col = 0; col < row.length; col++) {
      const cellValue = this.cellToString(row[col]);
      if (cellValue?.trim() === label && col + 1 < row.length) {
        return this.cellToTrimmedString(row[col + 1]) ?? null;
      }
    }
    return null;
  }

  /**
   * Parse Excel file and extract header data and transactions
   */
  async parseExcelFile(buffer: Buffer, correlationId: string): Promise<{
    header: ExcelHeaderData;
    transactions: ExcelTransactionRow[];
  }> {
    this.logger.log(`[${correlationId}] Parsing Excel file`);

    try {
      const workbook = XLSX.read(buffer, { type: 'buffer' });
      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];

      // Convert to JSON for easier parsing
      // Use raw: true to get raw cell values (numbers for dates, which we'll convert)
      // This gives us more control over date parsing
      const rows = XLSX.utils.sheet_to_json<WorksheetRow>(worksheet, {
        header: 1,
        defval: null,
        raw: true // Get raw values - dates will be Excel serial numbers or Date objects
      });

      // Parse header rows (1-6, 0-indexed: 0-5)
      // Row 4 format: "Time Period: From 10-10-2025 00:00:00 To 13-10-2025 23:59:59"
      // Dates are in columns C and E (indices 2 and 4), but may contain "From" and "To" prefixes
      const timeFromStr = this.cellToString(rows[3]?.[2]) ?? '';
      const timeToStr = this.cellToString(rows[3]?.[4]) ?? '';

      // Extract date from string, removing "From" and "To" prefixes if present
      const timeFromClean = timeFromStr.replace(/^From\s+/i, '').trim();
      const timeToClean = timeToStr.replace(/^To\s+/i, '').trim();

      const header: ExcelHeaderData = {
        accountHolder: this.cellToString(rows[0]?.[1]) ?? '', // Row 1, Column B
        shortCode: this.cellToTrimmedString(rows[1]?.[1]), // Row 2, Column B
        account: this.cellToTrimmedString(rows[2]?.[1]), // Row 3, Column B
        timeFrom: this.parseDateTime(timeFromClean), // Row 4, Column C
        timeTo: this.parseDateTime(timeToClean), // Row 4, Column E
        operator: this.cellToTrimmedString(rows[4]?.[1]), // Row 5, Column B
      };

      // Parse Date of Report from Row 5, Column F (index 5)
      // Row 5 format: "Operator: jponyango Date of Report: 13-10-2025 12:36:39"
      const row5Text = (rows[4] ?? [])
        .map((cell) => this.cellToString(cell) ?? '')
        .join(' '); // Join all cells in row 5 to search for date
      const reportDateMatch = row5Text.match(/Date of Report:\s*(\d{2}-\d{2}-\d{4}\s+\d{2}:\d{2}:\d{2})/i);
      if (reportDateMatch) {
        header.reportDate = this.parseDateTime(reportDateMatch[1]);
      } else {
        // Fallback: try to parse from column F directly if it contains a date
        const reportDateStr = this.cellToString(rows[4]?.[5]);
        if (reportDateStr) {
          const parsedDate = this.parseDateTime(reportDateStr);
          // Only use if it's a valid date (not the fallback current date)
          if (parsedDate && parsedDate.getTime() !== new Date().getTime()) {
            header.reportDate = parsedDate;
          }
        }
      }

      // Parse row 6 values directly from specific columns (0-indexed row 5)
      // Row 6 format: Opening Balance: X Closing Balance: Y Available Balance: Z Total Paid In: A Total Withdrawn: B
      // Values are in columns B, D, F, H, J (indices 1, 3, 5, 7, 9) based on user's description
      const row6 = rows[5] ?? [];

      // First try direct column access (primary method based on user feedback)
      // Then fallback to label matching if direct access doesn't work
      let openingBalanceStr = this.cellToTrimmedString(row6[1]);
      let closingBalanceStr = this.cellToTrimmedString(row6[3]);
      let availableBalanceStr = this.cellToTrimmedString(row6[5]);
      let totalPaidInStr = this.cellToTrimmedString(row6[7]);
      let totalWithdrawnStr = this.cellToTrimmedString(row6[9]);

      // Fallback to label matching if direct access didn't yield values
      openingBalanceStr ??= this.findValueByLabel(rows, 5, 'Opening Balance') ?? undefined;
      closingBalanceStr ??= this.findValueByLabel(rows, 5, 'Closing Balance') ?? undefined;
      availableBalanceStr ??= this.findValueByLabel(rows, 5, 'Available Balance') ?? undefined;
      totalPaidInStr ??= this.findValueByLabel(rows, 5, 'Total Paid In') ?? undefined;
      totalWithdrawnStr ??= this.findValueByLabel(rows, 5, 'Total Withdrawn') ?? undefined;

      header.openingBalance = openingBalanceStr ? this.parseDecimal(openingBalanceStr) : undefined;
      header.closingBalance = closingBalanceStr ? this.parseDecimal(closingBalanceStr) : undefined;
      header.availableBalance = availableBalanceStr ? this.parseDecimal(availableBalanceStr) : undefined;
      header.totalPaidIn = totalPaidInStr ? this.parseDecimal(totalPaidInStr) : undefined;
      header.totalWithdrawn = totalWithdrawnStr ? this.parseDecimal(totalWithdrawnStr) : undefined;

      // Parse transaction rows (row 7+, 0-indexed: 6+)
      // First, find the header row (should be row 7, index 6)
      let headerRowIndex = 6; // Default to row 7
      const transactions: ExcelTransactionRow[] = [];

      // Find the actual header row by looking for "Receipt No." in column A
      for (let i = 6; i < Math.min(10, rows.length); i++) {
        if (rows[i]?.[0]?.toString()?.trim() === 'Receipt No.') {
          headerRowIndex = i;
          break;
        }
      }

      // Parse transactions starting from the row after the header
      for (let i = headerRowIndex + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row) continue; // Skip empty rows

        const transactionReference = this.cellToTrimmedString(row[0]);
        if (!transactionReference) continue; // Skip rows without receipt number

        // Parse dates - handle Date objects, numbers (Excel serial), or strings
        const completionTimeValue = row[1];
        const initiationTimeValue = row[2];

        const transaction: ExcelTransactionRow = {
          transactionReference,
          completionTime: this.parseDateTime(completionTimeValue ?? ''), // Column B
          initiationTime: this.parseDateTime(initiationTimeValue ?? ''), // Column C
          paymentDetails: this.cellToTrimmedString(row[3]), // Column D
          transactionStatus: this.cellToTrimmedString(row[4]), // Column E
          paidIn: this.parseDecimal(this.cellToString(row[5])), // Column F
          withdrawn: this.parseDecimal(this.cellToString(row[6])), // Column G
          accountBalance: this.parseDecimal(this.cellToString(row[7])), // Column H
          balanceConfirmed: this.cellToTrimmedString(row[8]), // Column I
          reasonType: this.cellToTrimmedString(row[9]) ?? 'Unmapped', // Column J
          otherPartyInfo: this.cellToTrimmedString(row[10]), // Column K
          linkedTransactionId: this.cellToTrimmedString(row[11]), // Column L
          accountNumber: this.cellToTrimmedString(row[12]), // Column M
        };

        transactions.push(transaction);
      }

      // Validate that we have the required header data
      if (!header.accountHolder || header.accountHolder.trim() === '') {
        throw new ValidationException(
          ErrorCodes.INVALID_FORMAT,
          'The Excel file does not meet the required format. Missing Account Holder information in row 1, column B.'
        );
      }

      if (!header.timeFrom || !header.timeTo || isNaN(header.timeFrom.getTime()) || isNaN(header.timeTo.getTime())) {
        throw new ValidationException(
          ErrorCodes.INVALID_FORMAT,
          'The Excel file does not meet the required format. Missing or invalid Time From/Time To information in row 4.'
        );
      }

      this.logger.log(`[${correlationId}] Parsed ${transactions.length} transactions from Excel file`);

      return { header, transactions };
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Error parsing Excel file: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined
      );

      // If it's already a ValidationException, re-throw it
      if (error instanceof ValidationException) {
        throw error;
      }

      // Check for common Excel parsing errors
      if (error instanceof Error) {
        if (error.message.includes('Cannot read') || error.message.includes('Unexpected')) {
          throw new ValidationException(
            ErrorCodes.INVALID_FORMAT,
            'The Excel file does not meet the required format. Please ensure the file is a valid MPESA statement with the correct structure (rows 1-6 contain header information, row 7+ contains transactions).'
          );
        }

        if (error.message.includes('corrupt') || error.message.includes('invalid')) {
          throw new ValidationException(
            ErrorCodes.INVALID_FORMAT,
            'The Excel file appears to be corrupted or invalid. Please ensure you are uploading a valid .xls or .xlsx file downloaded from the MPESA portal.'
          );
        }
      }

      // Generic parsing error
      throw new ValidationException(
        ErrorCodes.INVALID_FORMAT,
        'The Excel file does not meet the required format requirements. Please ensure the file is a valid MPESA statement downloaded from the MPESA portal with the correct structure.'
      );
    }
  }

  /**
   * Parse decimal value from string (handles commas and currency symbols)
   */
  private parseDecimal(value: string | undefined): number {
    if (!value) return 0;
    // Remove commas, currency symbols, and whitespace
    const cleaned = value.toString().replace(/[,\s$KES]/g, '');
    const parsed = parseFloat(cleaned);
    return isNaN(parsed) ? 0 : parsed;
  }

  /**
   * Parse datetime from string or Date object (handles various formats)
   * IMPORTANT: We use DD-MM-YYYY format (not MM-DD-YYYY)
   */
  private parseDateTime(value: string | Date | number): Date {
    // Handle Date objects directly
    if (value instanceof Date) {
      return value;
    }

    // Handle numbers (Excel date serial numbers)
    if (typeof value === 'number') {
      if (value > 0 && value < 100000) {
        // Excel dates are days since 1900-01-01
        const excelEpoch = new Date(1899, 11, 30);
        return new Date(excelEpoch.getTime() + value * 86400000);
      }
      // If it's a timestamp (milliseconds since epoch), use it directly
      if (value > 1000000000000) {
        return new Date(value);
      }
    }

    if (!value || (typeof value === 'string' && value.trim() === '')) {
      return new Date();
    }

    const trimmed = typeof value === 'string' ? value.trim() : String(value).trim();

    // Try parsing as Excel date number (if it's a string that looks like a number)
    const excelDate = parseFloat(trimmed);
    if (!isNaN(excelDate) && excelDate > 0 && excelDate < 100000 && trimmed.match(/^\d+(\.\d+)?$/)) {
      // Excel dates are days since 1900-01-01
      const excelEpoch = new Date(1899, 11, 30);
      return new Date(excelEpoch.getTime() + excelDate * 86400000);
    }

    // Try DD-MM-YYYY format FIRST (this is our primary format)
    // Format: DD-MM-YYYY HH:MM:SS or DD-MM-YYYY
    const ddMmYyyyMatch = trimmed.match(/^(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2}))?$/);
    if (ddMmYyyyMatch) {
      const day = parseInt(ddMmYyyyMatch[1], 10);
      const month = parseInt(ddMmYyyyMatch[2], 10);
      const year = parseInt(ddMmYyyyMatch[3], 10);
      const hours = ddMmYyyyMatch[4] ? parseInt(ddMmYyyyMatch[4], 10) : 0;
      const minutes = ddMmYyyyMatch[5] ? parseInt(ddMmYyyyMatch[5], 10) : 0;
      const seconds = ddMmYyyyMatch[6] ? parseInt(ddMmYyyyMatch[6], 10) : 0;

      // Validate date (day should be 1-31, month should be 1-12)
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        // Use Date.UTC to create dates in UTC timezone (matching database storage)
        return new Date(Date.UTC(year, month - 1, day, hours, minutes, seconds));
      }
    }

    // Try YYYY-MM-DD format (ISO format)
    const yyyyMmDdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}):(\d{2}))?$/);
    if (yyyyMmDdMatch) {
      const year = parseInt(yyyyMmDdMatch[1], 10);
      const month = parseInt(yyyyMmDdMatch[2], 10);
      const day = parseInt(yyyyMmDdMatch[3], 10);
      const hours = yyyyMmDdMatch[4] ? parseInt(yyyyMmDdMatch[4], 10) : 0;
      const minutes = yyyyMmDdMatch[5] ? parseInt(yyyyMmDdMatch[5], 10) : 0;
      const seconds = yyyyMmDdMatch[6] ? parseInt(yyyyMmDdMatch[6], 10) : 0;

      // Use Date.UTC to create dates in UTC timezone (matching database storage)
      return new Date(Date.UTC(year, month - 1, day, hours, minutes, seconds));
    }

    // Try ISO string format (only if it's clearly an ISO format to avoid MM-DD-YYYY misinterpretation)
    if (trimmed.includes('T') || trimmed.match(/^\d{4}-\d{2}-\d{2}T/)) {
      const isoDate = new Date(trimmed);
      if (!isNaN(isoDate.getTime())) {
        return isoDate;
      }
    }

    // Fallback: log warning and return current date
    this.logger.warn(`Could not parse date: "${value}" (type: ${typeof value})`);
    return new Date();
  }

  /**
   * Upload and parse MPESA statement file
   */
  async uploadAndParseStatement(
    file: Express.Multer.File,
    userId: string,
    correlationId: string
  ) {
    this.logger.log(`[${correlationId}] Uploading and parsing MPESA statement: ${file.originalname}`);

    // Validate file type
    const allowedMimeTypes = [
      'application/vnd.ms-excel', // .xls
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
    ];
    const allowedExtensions = ['.xls', '.xlsx'];

    const fileExtension = file.originalname.toLowerCase().substring(file.originalname.lastIndexOf('.'));
    if (!allowedExtensions.includes(fileExtension) && !allowedMimeTypes.includes(file.mimetype)) {
      throw new ValidationException(
        ErrorCodes.INVALID_FORMAT,
        'Invalid file type. Only .xls and .xlsx files are allowed. Please upload a valid MPESA statement file.'
      );
    }

    // Parse Excel file FIRST to validate it before storing
    // This way we don't store invalid/corrupted files
    const { header, transactions } = await this.parseExcelFile(file.buffer, correlationId);

    // Store file only after successful parsing
    const filePath = await this.storeFile(file, userId, correlationId);

    // Track statistics for deduplication
    const totalItems = transactions.length;
    let matchedIpnRecords = 0;
    let matchedStatementRecords = 0;
    let gapsFilled = 0;
    let errors = 0;

    // Check each transaction for existing records (IPN or STATEMENT) before creating
    const itemsToCreate: Array<{
      transactionReference: string;
      completionTime: Date;
      initiationTime: Date;
      paymentDetails?: string;
      transactionStatus?: string;
      paidIn: number;
      withdrawn: number;
      accountBalance: number;
      balanceConfirmed?: string;
      reasonType: MpesaStatementReasonType;
      otherPartyInfo?: string;
      linkedTransactionId?: string;
      accountNumber?: string;
      source: MpesaPaymentSource;
    }> = [];

    this.logger.log(
      JSON.stringify({
        event: 'STATEMENT_UPLOAD_DEDUPLICATION_START',
        correlationId,
        totalItems,
        timestamp: new Date().toISOString(),
      })
    );

    // Collect IDs of existing items (IPN or STATEMENT) for policy payment processing
    const existingItemIds: string[] = [];

    // One lookup per chunk of transaction references, instead of one query per statement row.
    const existingByReference = await this.findExistingItemsByTransactionReference(
      transactions.map((t) => t.transactionReference),
      correlationId
    );

    for (const transaction of transactions) {
      try {
        const existingRecord = existingByReference.get(transaction.transactionReference);

        if (existingRecord) {
          existingItemIds.push(existingRecord.id);
          if (existingRecord.source === MpesaPaymentSource.IPN) {
            matchedIpnRecords++;
            this.logger.debug(
              JSON.stringify({
                event: 'STATEMENT_ITEM_MATCHED_IPN',
                correlationId,
                transactionReference: transaction.transactionReference,
                timestamp: new Date().toISOString(),
              })
            );
          } else {
            matchedStatementRecords++;
            this.logger.debug(
              JSON.stringify({
                event: 'STATEMENT_ITEM_MATCHED_STATEMENT',
                correlationId,
                transactionReference: transaction.transactionReference,
                timestamp: new Date().toISOString(),
              })
            );
          }
        } else {
          // No existing record - create statement record (gap filled)
          itemsToCreate.push({
            transactionReference: transaction.transactionReference,
            completionTime: transaction.completionTime,
            initiationTime: transaction.initiationTime,
            paymentDetails: transaction.paymentDetails,
            transactionStatus: transaction.transactionStatus,
            paidIn: transaction.paidIn,
            withdrawn: transaction.withdrawn,
            accountBalance: transaction.accountBalance,
            balanceConfirmed: transaction.balanceConfirmed,
            reasonType: this.mapReasonType(transaction.reasonType),
            otherPartyInfo: transaction.otherPartyInfo,
            linkedTransactionId: transaction.linkedTransactionId,
            accountNumber: transaction.accountNumber,
            source: MpesaPaymentSource.STATEMENT,
          });
          gapsFilled++;
        }
      } catch (error) {
        // Track errors but continue processing other transactions
        errors++;
        this.logger.error(
          JSON.stringify({
            event: 'STATEMENT_ITEM_PROCESSING_ERROR',
            correlationId,
            transactionReference: transaction.transactionReference,
            error: error instanceof Error ? error.message : 'Unknown error',
            stack: error instanceof Error ? error.stack : undefined,
            timestamp: new Date().toISOString(),
          })
        );
      }
    }

    // Validate statistics equation
    const calculatedTotal = matchedIpnRecords + matchedStatementRecords + gapsFilled + errors;
    if (calculatedTotal !== totalItems) {
      const errorMessage = `Statistics validation failed: matchedIpnRecords (${matchedIpnRecords}) + matchedStatementRecords (${matchedStatementRecords}) + gapsFilled (${gapsFilled}) + errors (${errors}) = ${calculatedTotal}, but totalItems = ${totalItems}`;
      this.logger.error(
        JSON.stringify({
          event: 'STATEMENT_STATISTICS_VALIDATION_ERROR',
          correlationId,
          matchedIpnRecords,
          matchedStatementRecords,
          gapsFilled,
          errors,
          totalItems,
          calculatedTotal,
          timestamp: new Date().toISOString(),
        })
      );
      throw new ValidationException(ErrorCodes.VALIDATION_ERROR, errorMessage);
    }

    // Save to database (create upload record with only non-duplicate items)
    const upload = await this.prismaService.mpesaPaymentReportUpload.create({
      data: {
        accountHolder: header.accountHolder,
        shortCode: header.shortCode,
        account: header.account,
        timeFrom: header.timeFrom,
        timeTo: header.timeTo,
        operator: header.operator,
        reportDate: header.reportDate,
        openingBalance: header.openingBalance,
        closingBalance: header.closingBalance,
        availableBalance: header.availableBalance,
        totalPaidIn: header.totalPaidIn,
        totalWithdrawn: header.totalWithdrawn,
        filePath,
        createdBy: userId,
        items: {
          create: itemsToCreate.map((item) => ({
            transactionReference: item.transactionReference,
            completionTime: item.completionTime,
            initiationTime: item.initiationTime,
            paymentDetails: item.paymentDetails,
            transactionStatus: item.transactionStatus,
            paidIn: item.paidIn,
            withdrawn: item.withdrawn,
            accountBalance: item.accountBalance,
            balanceConfirmed: item.balanceConfirmed,
            reasonType: item.reasonType,
            otherPartyInfo: item.otherPartyInfo,
            linkedTransactionId: item.linkedTransactionId,
            accountNumber: item.accountNumber,
            source: item.source,
          })),
        },
      },
      include: {
        _count: {
          select: {
            items: true,
          },
        },
      },
    });

    this.logger.log(
      JSON.stringify({
        event: 'STATEMENT_UPLOAD_COMPLETED',
        correlationId,
        uploadId: upload.id,
        totalItems,
        matchedIpnRecords,
        matchedStatementRecords,
        gapsFilled,
        errors,
        itemsCreated: upload._count.items,
        timestamp: new Date().toISOString(),
      })
    );

    // Process newly created STATEMENT items into policy_payments
    let processing: StatementItemsProcessingResult = {
      policyPaymentsCreated: 0,
      policyPaymentsSkippedAlreadyExist: 0,
      itemsUpdatedAsProcessed: 0,
      noPolicyMatch: 0,
      noAccountNumber: 0,
      zeroOrNegativePaidIn: 0,
      processingErrors: 0,
    };

    const createdItemIds =
      upload._count.items > 0
        ? (
            await this.prismaService.mpesaPaymentReportItem.findMany({
              where: { mpesaPaymentReportUploadId: upload.id },
              select: { id: true },
            })
          ).map((i) => i.id)
        : [];
    const allItemIdsToProcess = [...new Set([...createdItemIds, ...existingItemIds])];
    if (allItemIdsToProcess.length > 0) {
      processing = await this.processStatementItemsToPolicyPayments(
        allItemIdsToProcess,
        correlationId
      );
    }

    return {
      upload: {
        id: upload.id,
        accountHolder: upload.accountHolder,
        shortCode: upload.shortCode ?? undefined,
        account: upload.account ?? undefined,
        timeFrom: upload.timeFrom,
        timeTo: upload.timeTo,
        operator: upload.operator ?? undefined,
        reportDate: upload.reportDate ?? undefined,
        openingBalance: upload.openingBalance ? Number(upload.openingBalance) : undefined,
        closingBalance: upload.closingBalance ? Number(upload.closingBalance) : undefined,
        availableBalance: upload.availableBalance ? Number(upload.availableBalance) : undefined,
        totalPaidIn: upload.totalPaidIn ? Number(upload.totalPaidIn) : undefined,
        totalWithdrawn: upload.totalWithdrawn ? Number(upload.totalWithdrawn) : undefined,
        filePath: upload.filePath ?? undefined,
        createdBy: upload.createdBy ?? undefined,
        createdAt: upload.createdAt,
        updatedAt: upload.updatedAt,
      },
      itemsCount: upload._count.items,
      totalItems,
      matchedIpnRecords,
      matchedStatementRecords,
      gapsFilled,
      errors,
      ...processing,
    };
  }

  /**
   * Normalize account number for matching (trim, remove spaces).
   * Used to match mpesa_payment_report_items.accountNumber with policies.paymentAcNumber.
   */
  private normalizeAccountNumber(value: string | null | undefined): string {
    if (!value || typeof value !== 'string') return '';
    return value.trim().replace(/\s/g, '');
  }

  private chunkValues<T>(values: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < values.length; i += size) {
      chunks.push(values.slice(i, i + size));
    }
    return chunks;
  }

  /**
   * Existing IPN/statement rows keyed by transaction reference.
   * If more than one row shares a reference, the first row returned is kept,
   * matching the previous findFirst behavior.
   */
  private async findExistingItemsByTransactionReference(
    references: Array<string | null | undefined>,
    correlationId: string
  ): Promise<Map<string, { id: string; source: MpesaPaymentSource }>> {
    const uniqueRefs = [...new Set(references.filter((ref): ref is string => !!ref))];
    const existingByReference = new Map<string, { id: string; source: MpesaPaymentSource }>();
    if (uniqueRefs.length === 0) return existingByReference;

    try {
      for (const chunk of this.chunkValues(uniqueRefs, 500)) {
        const rows = await this.prismaService.mpesaPaymentReportItem.findMany({
          where: { transactionReference: { in: chunk } },
          select: { id: true, source: true, transactionReference: true },
        });
        for (const row of rows) {
          if (!row.transactionReference || existingByReference.has(row.transactionReference)) {
            continue;
          }
          existingByReference.set(row.transactionReference, {
            id: row.id,
            source: row.source,
          });
        }
      }
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'STATEMENT_UPLOAD_DEDUPLICATION_LOOKUP_ERROR',
          correlationId,
          referenceCount: uniqueRefs.length,
          error: error instanceof Error ? error.message : 'Unknown error',
          timestamp: new Date().toISOString(),
        })
      );
      throw error;
    }

    return existingByReference;
  }

  /**
   * Policies whose paymentAcNumber matches one of the statement accounts after
   * trim + space removal. Does not load the full policy account list.
   */
  private async findPoliciesByNormalizedPaymentAccounts(
    normalizedAccounts: string[]
  ): Promise<Map<string, { id: string; status: string }>> {
    const policyByAccount = new Map<string, { id: string; status: string }>();
    const accounts = [...new Set(normalizedAccounts.filter(Boolean))];
    if (accounts.length === 0) return policyByAccount;

    for (const chunk of this.chunkValues(accounts, 500)) {
      const policies = await this.prismaService.$queryRaw<
        Array<{ id: string; status: string; paymentAcNumber: string | null }>
      >`
        SELECT id, status::text AS status, "paymentAcNumber"
        FROM policies
        WHERE "paymentAcNumber" IS NOT NULL
          AND REPLACE(TRIM("paymentAcNumber"), ' ', '') IN (${Prisma.join(chunk)})
      `;
      for (const policy of policies) {
        const norm = this.normalizeAccountNumber(policy.paymentAcNumber);
        if (norm) policyByAccount.set(norm, { id: policy.id, status: policy.status });
      }
    }

    return policyByAccount;
  }

  /**
   * Process MpesaPaymentReportItems (IPN or STATEMENT) into policy_payments.
   * Groups items by accountNumber for efficient policy lookups, matches policies by paymentAcNumber,
   * and creates policy_payments records when they don't exist.
   * If policy_payment already exists: sets isProcessed=true and isMapped=true on the item (sync).
   * Updates isProcessed and isMapped only when the item is successfully matched to a policy_payment.
   */
  async processStatementItemsToPolicyPayments(
    itemIds: string[],
    correlationId: string
  ): Promise<StatementItemsProcessingResult> {
    const result: StatementItemsProcessingResult = {
      policyPaymentsCreated: 0,
      policyPaymentsSkippedAlreadyExist: 0,
      itemsUpdatedAsProcessed: 0,
      noPolicyMatch: 0,
      noAccountNumber: 0,
      zeroOrNegativePaidIn: 0,
      processingErrors: 0,
    };

    if (itemIds.length === 0) return result;

    const items = await this.prismaService.mpesaPaymentReportItem.findMany({
      where: { id: { in: itemIds } },
      select: {
        id: true,
        transactionReference: true,
        paidIn: true,
        completionTime: true,
        accountNumber: true,
        isProcessed: true,
        isMapped: true,
      },
    });

    // Group by normalized accountNumber
    const byAccount = new Map<string, typeof items>();
    for (const item of items) {
      const norm = this.normalizeAccountNumber(item.accountNumber);
      if (!norm) {
        result.noAccountNumber++;
        continue;
      }
      const paidIn = Number(item.paidIn);
      if (paidIn <= 0) {
        result.zeroOrNegativePaidIn++;
        continue;
      }
      if (!byAccount.has(norm)) byAccount.set(norm, []);
      byAccount.get(norm)!.push(item);
    }

    // Look up only policies whose normalized payment account appears on this statement.
    const policyByAccount = await this.findPoliciesByNormalizedPaymentAccounts(
      Array.from(byAccount.keys())
    );

    // Check which transactionReferences already exist in policy_payments (only non-null refs)
    const refs = items.map((i) => i.transactionReference).filter((r): r is string => r != null);
    const existingPayments = await this.prismaService.policyPayment.findMany({
      where: { transactionReference: { in: refs }, detachedAt: null },
      select: { transactionReference: true },
    });
    const existingRefs = new Set(existingPayments.map((p) => p.transactionReference));

    for (const [accountNorm, groupItems] of byAccount) {
      const policy = policyByAccount.get(accountNorm);
      if (!policy) {
        result.noPolicyMatch += groupItems.length;
        continue;
      }

      for (const item of groupItems) {
        if (item.transactionReference == null || item.completionTime == null) {
          continue; // Skip blob-only or incomplete items
        }
        const txRef = item.transactionReference;
        const compTime = item.completionTime;
        try {
          if (existingRefs.has(txRef)) {
            result.policyPaymentsSkippedAlreadyExist++;
            await markReportItemsMappedIfPaymentExists(this.prismaService, txRef);
            if (!item.isProcessed || !item.isMapped) {
              result.itemsUpdatedAsProcessed++;
            }
            continue;
          }

          await this.prismaService.$transaction(async (tx) => {
            const wasPendingActivation = policy.status === 'PENDING_ACTIVATION';
            const payment = await tx.policyPayment.create({
              data: {
                policyId: policy.id,
                paymentType: 'MPESA',
                transactionReference: txRef,
                amount: Number(item.paidIn ?? 0),
                accountNumber: item.accountNumber,
                expectedPaymentDate: compTime,
                actualPaymentDate: compTime,
                details: 'M-Pesa statement import',
                paymentStatus: 'COMPLETED',
              },
            });

            await tx.mpesaPaymentReportItem.update({
              where: { id: item.id },
              data: { isProcessed: true, isMapped: true },
            });
            await tx.mpesaPaymentReportItem.updateMany({
              where: {
                transactionReference: txRef,
                OR: [{ isMapped: false }, { isProcessed: false }],
              },
              data: { isProcessed: true, isMapped: true },
            });

            existingRefs.add(txRef);
            result.policyPaymentsCreated++;
            result.itemsUpdatedAsProcessed++;

            let activationSucceeded = !wasPendingActivation;
            if (wasPendingActivation) {
              activationSucceeded = false;
              try {
                await this.policyService.activatePolicy(policy.id, correlationId, tx);
                activationSucceeded = true;
              } catch (activationError) {
                this.logger.error(
                  `[${correlationId}] Statement import activation failed for policy ${policy.id}: ${
                    activationError instanceof Error ? activationError.message : String(activationError)
                  }`,
                );
              }
            }

            return {
              policyPaymentId: payment.id,
              policyId: policy.id,
              wasPendingActivation,
              activationSucceeded,
            };
          }).then((smsContext) => {
            if (smsContext) {
              this.paymentMessagingService.notifyMatchedPaymentSmsAsync({
                policyPaymentId: smsContext.policyPaymentId,
                wasPendingActivation: smsContext.wasPendingActivation,
                activationSucceeded: smsContext.activationSucceeded,
                correlationId,
              });
              if (!smsContext.wasPendingActivation || smsContext.activationSucceeded) {
                this.policyLifecycleService
                  .applyPaymentToPolicyLifecycle(smsContext.policyId, correlationId)
                  .catch((error) => {
                    this.logger.warn(
                      `[${correlationId}] applyPaymentToPolicyLifecycle failed for policy ${smsContext.policyId}: ${
                        error instanceof Error ? error.message : String(error)
                      }`
                    );
                  });
              }
            }
          });
        } catch (error) {
          result.processingErrors++;
          this.logger.error(
            JSON.stringify({
              event: 'STATEMENT_ITEM_POLICY_PAYMENT_ERROR',
              correlationId,
              itemId: item.id,
              transactionReference: item.transactionReference,
              error: error instanceof Error ? error.message : 'Unknown error',
              timestamp: new Date().toISOString(),
            })
          );
        }
      }
    }

    this.logger.log(
      JSON.stringify({
        event: 'STATEMENT_ITEMS_PROCESSED_TO_POLICY_PAYMENTS',
        correlationId,
        ...result,
        timestamp: new Date().toISOString(),
      })
    );

    return result;
  }

  /**
   * Resolve display name for createdBy userId: try Brand Ambassador first, then Supabase Auth.
   */
  private async getCreatedByDisplayName(userId: string): Promise<string> {
    const brandAmbassador = await this.prismaService.brandAmbassador.findUnique({
      where: { userId },
      select: { displayName: true },
    });
    if (brandAmbassador?.displayName) {
      return brandAmbassador.displayName;
    }
    return this.supabaseService.getUserDisplayName(userId);
  }

  /**
   * Get list of uploads with pagination
   */
  async getUploads(page: number = 1, pageSize: number = 20, correlationId: string) {
    this.logger.log(`[${correlationId}] Getting uploads, page ${page}, pageSize ${pageSize}`);

    try {
      const validatedPage = Math.max(1, page);
      const validatedPageSize = Math.min(100, Math.max(1, pageSize));
      const skip = (validatedPage - 1) * validatedPageSize;

      const [uploads, totalCount] = await Promise.all([
        this.prismaService.mpesaPaymentReportUpload.findMany({
          skip,
          take: validatedPageSize,
          orderBy: {
            createdAt: 'desc',
          },
        }),
        this.prismaService.mpesaPaymentReportUpload.count(),
      ]);

      const totalPages = Math.ceil(totalCount / validatedPageSize);

      const createdByIds = [...new Set(uploads.map((u) => u.createdBy).filter((id): id is string => id != null))];
      const createdByDisplayNames = new Map<string, string>();
      await Promise.all(
        createdByIds.map(async (userId) => {
          const name = await this.getCreatedByDisplayName(userId);
          createdByDisplayNames.set(userId, name);
        })
      );

      const uploadsDto = uploads.map((u) => ({
        id: u.id,
        accountHolder: u.accountHolder,
        shortCode: u.shortCode ?? undefined,
        account: u.account ?? undefined,
        timeFrom: u.timeFrom,
        timeTo: u.timeTo,
        operator: u.operator ?? undefined,
        reportDate: u.reportDate ?? undefined,
        openingBalance: u.openingBalance ? Number(u.openingBalance) : undefined,
        closingBalance: u.closingBalance ? Number(u.closingBalance) : undefined,
        availableBalance: u.availableBalance ? Number(u.availableBalance) : undefined,
        totalPaidIn: u.totalPaidIn ? Number(u.totalPaidIn) : undefined,
        totalWithdrawn: u.totalWithdrawn ? Number(u.totalWithdrawn) : undefined,
        filePath: u.filePath ?? undefined,
        createdBy: u.createdBy ?? undefined,
        createdByDisplayName: u.createdBy ? createdByDisplayNames.get(u.createdBy) : undefined,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      }));

      return {
        data: uploadsDto,
        pagination: {
          page: validatedPage,
          pageSize: validatedPageSize,
          totalItems: totalCount,
          totalPages,
          hasNextPage: validatedPage < totalPages,
          hasPreviousPage: validatedPage > 1,
        },
      };
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Error getting uploads: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined
      );
      throw error;
    }
  }

  /**
   * Get upload details with transaction items
   */
  async getUploadDetails(
    uploadId: string,
    page: number = 1,
    pageSize: number = 20,
    correlationId: string
  ) {
    this.logger.log(`[${correlationId}] Getting upload details: ${uploadId}`);

    try {
      const upload = await this.prismaService.mpesaPaymentReportUpload.findUnique({
        where: { id: uploadId },
      });

      if (!upload) {
        throw new BadRequestException(`Upload with ID ${uploadId} not found`);
      }

      let createdByDisplayName: string | undefined;
      if (upload.createdBy) {
        createdByDisplayName = await this.getCreatedByDisplayName(upload.createdBy);
      }

      const validatedPage = Math.max(1, page);
      const validatedPageSize = Math.min(100, Math.max(1, pageSize));
      const skip = (validatedPage - 1) * validatedPageSize;

      const [items, totalCount] = await Promise.all([
        this.prismaService.mpesaPaymentReportItem.findMany({
          where: { mpesaPaymentReportUploadId: uploadId },
          skip,
          take: validatedPageSize,
          orderBy: {
            completionTime: 'desc',
          },
          select: {
            id: true,
            transactionReference: true,
            completionTime: true,
            initiationTime: true,
            paymentDetails: true,
            transactionStatus: true,
            paidIn: true,
            withdrawn: true,
            accountBalance: true,
            balanceConfirmed: true,
            reasonType: true,
            otherPartyInfo: true,
            linkedTransactionId: true,
            accountNumber: true,
            isProcessed: true,
            isMapped: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
        this.prismaService.mpesaPaymentReportItem.count({
          where: { mpesaPaymentReportUploadId: uploadId },
        }),
      ]);

      const totalPages = Math.ceil(totalCount / validatedPageSize);

      const itemsDto = items.map((item) => ({
        id: item.id,
        transactionReference: item.transactionReference ?? '',
        completionTime: item.completionTime ?? new Date(0),
        initiationTime: item.initiationTime ?? new Date(0),
        paymentDetails: item.paymentDetails ?? undefined,
        transactionStatus: item.transactionStatus ?? undefined,
        paidIn: Number(item.paidIn ?? 0),
        withdrawn: Number(item.withdrawn ?? 0),
        accountBalance: Number(item.accountBalance ?? 0),
        balanceConfirmed: item.balanceConfirmed ?? undefined,
        reasonType: item.reasonType ?? MpesaStatementReasonType.Unmapped,
        otherPartyInfo: item.otherPartyInfo ?? undefined,
        linkedTransactionId: item.linkedTransactionId ?? undefined,
        accountNumber: item.accountNumber ?? undefined,
        isProcessed: item.isProcessed,
        isMapped: item.isMapped,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      }));

      return {
        upload: {
          id: upload.id,
          accountHolder: upload.accountHolder,
          shortCode: upload.shortCode ?? undefined,
          account: upload.account ?? undefined,
          timeFrom: upload.timeFrom,
          timeTo: upload.timeTo,
          operator: upload.operator ?? undefined,
          reportDate: upload.reportDate ?? undefined,
          openingBalance: upload.openingBalance ? Number(upload.openingBalance) : undefined,
          closingBalance: upload.closingBalance ? Number(upload.closingBalance) : undefined,
          availableBalance: upload.availableBalance ? Number(upload.availableBalance) : undefined,
          totalPaidIn: upload.totalPaidIn ? Number(upload.totalPaidIn) : undefined,
          totalWithdrawn: upload.totalWithdrawn ? Number(upload.totalWithdrawn) : undefined,
          filePath: upload.filePath ?? undefined,
          createdBy: upload.createdBy ?? undefined,
          createdByDisplayName,
          createdAt: upload.createdAt,
          updatedAt: upload.updatedAt,
        },
        items: itemsDto,
        pagination: {
          page: validatedPage,
          pageSize: validatedPageSize,
          totalItems: totalCount,
          totalPages,
          hasNextPage: validatedPage < totalPages,
          hasPreviousPage: validatedPage > 1,
        },
      };
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Error getting upload details: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined
      );
      throw error;
    }
  }

  /**
   * List unmapped M-Pesa report items for a wrong account number (admin remap lookup).
   * Page size is fixed at 20 so the lookup cannot return an unbounded set.
   */
  async listUnmappedMpesaPaymentsForRemap(
    customerId: string,
    policyId: string,
    accountNumber: string,
    correlationId: string,
    page: number = 1
  ): Promise<{
    items: Array<{
      id: string;
      transactionReference: string;
      paidIn: number;
      completionTime: string;
      accountNumber: string | null;
      source: MpesaPaymentSource;
    }>;
    pagination: {
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
      hasNextPage: boolean;
      hasPreviousPage: boolean;
    };
  }> {
    await this.loadPolicyForRemap(customerId, policyId, correlationId);

    const normalized = this.normalizeAccountNumber(accountNumber);
    if (!normalized) {
      throw ValidationException.forField('accountNumber', 'Account number is required');
    }

    const pageSize = 20;
    const validatedPage = Number.isFinite(page) && page >= 1 ? Math.trunc(page) : 1;
    const offset = (validatedPage - 1) * pageSize;

    const [countRows, rows] = await Promise.all([
      this.prismaService.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM mpesa_payment_report_items
        WHERE "isProcessed" = true
          AND "isMapped" = false
          AND "paidIn" > 0
          AND "transactionReference" IS NOT NULL
          AND "completionTime" IS NOT NULL
          AND REPLACE(TRIM(COALESCE("accountNumber", '')), ' ', '') = ${normalized}
      `,
      this.prismaService.$queryRaw<
        Array<{
          id: string;
          transactionReference: string;
          paidIn: number;
          completionTime: Date;
          accountNumber: string | null;
          source: MpesaPaymentSource;
        }>
      >`
        SELECT id, "transactionReference", "paidIn", "completionTime", "accountNumber", source
        FROM mpesa_payment_report_items
        WHERE "isProcessed" = true
          AND "isMapped" = false
          AND "paidIn" > 0
          AND "transactionReference" IS NOT NULL
          AND "completionTime" IS NOT NULL
          AND REPLACE(TRIM(COALESCE("accountNumber", '')), ' ', '') = ${normalized}
        ORDER BY "completionTime" ASC
        LIMIT ${pageSize}
        OFFSET ${offset}
      `,
    ]);

    const totalItems = Number(countRows[0]?.count ?? 0);
    const totalPages = Math.ceil(totalItems / pageSize);

    return {
      items: rows.map((row) => ({
        id: row.id,
        transactionReference: row.transactionReference,
        paidIn: Number(row.paidIn),
        completionTime: row.completionTime.toISOString(),
        accountNumber: row.accountNumber,
        source: row.source,
      })),
      pagination: {
        page: validatedPage,
        pageSize,
        totalItems,
        totalPages,
        hasNextPage: validatedPage < totalPages,
        hasPreviousPage: validatedPage > 1,
      },
    };
  }

  /**
   * Remap selected unmapped M-Pesa report items onto a customer policy (admin).
   */
  async remapMpesaPaymentsToPolicy(
    customerId: string,
    policyId: string,
    params: { accountNumber: string; itemIds: string[]; reason: string },
    correlationId: string
  ): Promise<{
    mappedCount: number;
    totalAmount: number;
    lifecycleAction: string;
    note?: string;
    message: string;
  }> {
    const wrongAccount = this.normalizeAccountNumber(params.accountNumber);
    if (!wrongAccount) {
      throw ValidationException.forField('accountNumber', 'Account number is required');
    }
    const reason = params.reason.trim();
    if (!reason) {
      throw ValidationException.forField('reason', 'Reason is required');
    }
    if (params.itemIds.length === 0) {
      throw ValidationException.forField('itemIds', 'Select at least one payment');
    }

    const policy = await this.loadPolicyForRemap(customerId, policyId, correlationId);
    if (policy.status === PolicyStatus.TERMINATED) {
      throw ValidationException.forField(
        'status',
        'Cannot remap payments onto a terminated policy'
      );
    }
    if (!policy.paymentAcNumber) {
      throw ValidationException.forField(
        'paymentAcNumber',
        'Policy has no payment account number'
      );
    }

    const uniqueItemIds = [...new Set(params.itemIds)];
    const items = await this.prismaService.mpesaPaymentReportItem.findMany({
      where: { id: { in: uniqueItemIds } },
      select: {
        id: true,
        transactionReference: true,
        paidIn: true,
        completionTime: true,
        accountNumber: true,
        isProcessed: true,
        isMapped: true,
      },
    });

    if (items.length !== uniqueItemIds.length) {
      throw ValidationException.forField('itemIds', 'One or more payment items were not found');
    }

    const eligible: typeof items = [];
    for (const item of items) {
      if (!item.isProcessed || item.isMapped) continue;
      if (this.normalizeAccountNumber(item.accountNumber) !== wrongAccount) {
        throw ValidationException.forField(
          'itemIds',
          'Selected payments must match the entered account number and be unmapped'
        );
      }
      if (
        item.transactionReference == null ||
        item.completionTime == null ||
        Number(item.paidIn) <= 0
      ) {
        continue;
      }
      eligible.push(item);
    }

    if (eligible.length === 0) {
      throw ValidationException.forField(
        'itemIds',
        'No eligible unmapped payments to remap'
      );
    }

    const detailsBase = `Admin remap from ${wrongAccount}: ${reason}`;
    const details =
      detailsBase.length > 500 ? detailsBase.slice(0, 497) + '...' : detailsBase;

    const wasPendingActivation = policy.status === PolicyStatus.PENDING_ACTIVATION;
    let mappedCount = 0;
    let totalAmount = 0;

    await this.prismaService.$transaction(async (tx) => {
      const refs = eligible
        .map((i) => i.transactionReference)
        .filter((r): r is string => r != null);
      const existingPayments = await tx.policyPayment.findMany({
        where: { transactionReference: { in: refs }, detachedAt: null },
        select: { transactionReference: true },
      });
      const existingRefs = new Set(existingPayments.map((p) => p.transactionReference));

      for (const item of eligible) {
        const txRef = item.transactionReference!;
        const compTime = item.completionTime!;
        const amount = Number(item.paidIn);

        if (existingRefs.has(txRef)) {
          await tx.mpesaPaymentReportItem.update({
            where: { id: item.id },
            data: {
              accountNumber: policy.paymentAcNumber,
              isProcessed: true,
              isMapped: true,
            },
          });
          continue;
        }

        await tx.policyPayment.create({
          data: {
            policyId: policy.id,
            paymentType: 'MPESA',
            transactionReference: txRef,
            amount,
            accountNumber: policy.customer.idNumber,
            expectedPaymentDate: compTime,
            actualPaymentDate: compTime,
            details,
            paymentStatus: 'COMPLETED',
            paymentSmsEnqueuedAt: new Date(),
          },
        });

        await tx.mpesaPaymentReportItem.update({
          where: { id: item.id },
          data: {
            accountNumber: policy.paymentAcNumber,
            isProcessed: true,
            isMapped: true,
          },
        });

        existingRefs.add(txRef);
        mappedCount += 1;
        totalAmount += amount;
      }
    });

    let lifecycleAction = 'noop';
    if (mappedCount > 0) {
      if (wasPendingActivation) {
        try {
          await this.policyService.activatePolicy(policy.id, correlationId);
          lifecycleAction = 'activated';
        } catch (activationError) {
          this.logger.error(
            `[${correlationId}] Remap activation failed for policy ${policy.id}: ${
              activationError instanceof Error ? activationError.message : String(activationError)
            }`
          );
          lifecycleAction = 'activation_failed';
        }
      }

      if (!wasPendingActivation || lifecycleAction === 'activated') {
        try {
          const result = await this.policyLifecycleService.applyPaymentToPolicyLifecycle(
            policy.id,
            correlationId
          );
          if (lifecycleAction === 'activated' && result.action === 'noop') {
            // keep activated
          } else if (lifecycleAction !== 'activated') {
            lifecycleAction = result.action;
          } else if (result.action !== 'noop') {
            lifecycleAction = `activated_then_${result.action}`;
          }
        } catch (lifecycleError) {
          this.logger.warn(
            `[${correlationId}] applyPaymentToPolicyLifecycle failed after remap for policy ${policy.id}: ${
              lifecycleError instanceof Error ? lifecycleError.message : String(lifecycleError)
            }`
          );
          if (lifecycleAction !== 'activated') {
            lifecycleAction = 'lifecycle_error';
          }
        }
      }

      await this.enqueuePaymentRemappedSms({
        customerId: policy.customerId,
        policyId: policy.id,
        firstName: policy.customer.firstName ?? '',
        policyNumber: policy.policyNumber,
        totalAmount,
        correlationId,
      });
    }

    let note: string | undefined;
    if (
      lifecycleAction === 'insufficient_restore' ||
      lifecycleAction === 'insufficient_inactive_restore'
    ) {
      note =
        lifecycleAction === 'insufficient_restore'
          ? 'Payments remapped; policy is still suspended'
          : 'Payments remapped; policy is still inactive';
    }

    this.logger.log(
      `[${correlationId}] Remapped ${mappedCount} M-Pesa payment(s) to policy ${policyId} (lifecycle=${lifecycleAction})`
    );

    return {
      mappedCount,
      totalAmount,
      lifecycleAction,
      note,
      message:
        mappedCount > 0
          ? `Remapped ${mappedCount} payment(s) totaling ${totalAmount}`
          : 'No new payments were created (already mapped or duplicates)',
    };
  }

  private async loadPolicyForRemap(
    customerId: string,
    policyId: string,
    correlationId: string
  ) {
    const policy = await this.prismaService.policy.findFirst({
      where: { id: policyId, customerId },
      select: {
        id: true,
        customerId: true,
        status: true,
        paymentAcNumber: true,
        policyNumber: true,
        customer: { select: { idNumber: true, firstName: true } },
      },
    });
    if (!policy) {
      this.logger.warn(
        `[${correlationId}] Policy ${policyId} not found for customer ${customerId}`
      );
      throw ValidationException.forField('policyId', 'Policy not found for customer');
    }
    return policy;
  }

  private async enqueuePaymentRemappedSms(params: {
    customerId: string;
    policyId: string;
    firstName: string;
    policyNumber: string | null;
    totalAmount: number;
    correlationId: string;
  }): Promise<boolean> {
    try {
      const settings = await this.systemSettings.getSnapshot();
      await this.messagingService.enqueue({
        templateKey: 'payment_remapped',
        customerId: params.customerId,
        policyId: params.policyId,
        placeholderValues: {
          first_name: params.firstName,
          amount: formatSmsAmount(params.totalAmount, settings.defaultSystemCurrency),
          policy_number: params.policyNumber ?? '',
          general_support_number: settings.general_support_number ?? '',
        },
        correlationId: params.correlationId,
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `[${params.correlationId}] Failed to enqueue payment_remapped SMS for policy ${params.policyId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return false;
    }
  }

  /**
   * List active (non-detached) payments on a policy for admin detach selection.
   */
  async listDetachablePayments(
    customerId: string,
    policyId: string,
    correlationId: string
  ): Promise<{
    items: Array<{
      id: number;
      transactionReference: string;
      amount: number;
      expectedPaymentDate: string;
      actualPaymentDate: string | null;
      paymentStatus: string;
      accountNumber: string | null;
      details: string | null;
    }>;
  }> {
    await this.loadPolicyForRemap(customerId, policyId, correlationId);

    const rows = await this.prismaService.policyPayment.findMany({
      where: {
        policyId,
        ...notDetachedPaymentWhere(),
        paymentStatus: {
          in: [PaymentStatus.COMPLETED, PaymentStatus.COMPLETED_PENDING_RECEIPT],
        },
      },
      orderBy: { expectedPaymentDate: 'desc' },
      select: {
        id: true,
        transactionReference: true,
        amount: true,
        expectedPaymentDate: true,
        actualPaymentDate: true,
        paymentStatus: true,
        accountNumber: true,
        details: true,
      },
    });

    return {
      items: rows.map((row) => ({
        id: row.id,
        transactionReference: row.transactionReference,
        amount: Number(row.amount),
        expectedPaymentDate: row.expectedPaymentDate.toISOString(),
        actualPaymentDate: row.actualPaymentDate?.toISOString() ?? null,
        paymentStatus: row.paymentStatus,
        accountNumber: row.accountNumber,
        details: row.details,
      })),
    };
  }

  /**
   * Soft-detach selected policy payments, update IPN account numbers, optionally rematch.
   */
  async detachPaymentsFromPolicy(
    customerId: string,
    policyId: string,
    params: {
      paymentIds: number[];
      newAccountNumber: string;
      reason: string;
      detachedBy: string;
    },
    correlationId: string
  ): Promise<{
    message: string;
    detachedCount: number;
    detachedTotalAmount: number;
    sourceLifecycleAction: string;
    rematchFound: boolean;
    targetPolicyId: string | null;
    targetPolicyNumber: string | null;
    rematchedCount: number;
    rematchedTotalAmount: number;
    targetLifecycleAction: string | null;
    detachSmsEnqueued: boolean;
    rematchSmsEnqueued: boolean;
    note?: string;
  }> {
    const reason = params.reason.trim();
    if (!reason) {
      throw ValidationException.forField('reason', 'Reason is required');
    }
    const newAccount = this.normalizeAccountNumber(params.newAccountNumber);
    if (!newAccount) {
      throw ValidationException.forField('newAccountNumber', 'Account number is required');
    }
    const uniquePaymentIds = [...new Set(params.paymentIds)];
    if (uniquePaymentIds.length === 0) {
      throw ValidationException.forField('paymentIds', 'Select at least one payment');
    }
    if (!params.detachedBy) {
      throw ValidationException.forField('detachedBy', 'Admin user id is required');
    }

    const sourcePolicy = await this.loadPolicyForRemap(customerId, policyId, correlationId);

    const payments = await this.prismaService.policyPayment.findMany({
      where: { id: { in: uniquePaymentIds } },
      select: {
        id: true,
        policyId: true,
        transactionReference: true,
        amount: true,
        expectedPaymentDate: true,
        actualPaymentDate: true,
        paymentStatus: true,
        detachedAt: true,
        details: true,
      },
    });

    if (payments.length !== uniquePaymentIds.length) {
      throw ValidationException.forField('paymentIds', 'One or more payments were not found');
    }

    for (const payment of payments) {
      if (payment.policyId !== policyId) {
        throw ValidationException.forField(
          'paymentIds',
          'Selected payments must belong to this policy'
        );
      }
      if (payment.detachedAt != null || payment.paymentStatus === PaymentStatus.DETACHED) {
        throw ValidationException.forField(
          'paymentIds',
          'Already detached payments cannot be detached again'
        );
      }
    }

    const originalRefs = payments.map((p) => p.transactionReference);
    const ipnItems = await this.prismaService.mpesaPaymentReportItem.findMany({
      where: { transactionReference: { in: originalRefs } },
      select: {
        id: true,
        transactionReference: true,
        paidIn: true,
        completionTime: true,
      },
    });
    const ipnByRef = new Map(
      ipnItems
        .filter((i) => i.transactionReference != null)
        .map((i) => [i.transactionReference as string, i])
    );

    const detailsBase = `Admin detach: ${reason}`;
    const details =
      detailsBase.length > 500 ? detailsBase.slice(0, 497) + '...' : detailsBase;
    const detachedAt = new Date();

    type RematchTarget = {
      id: string;
      customerId: string;
      paymentAcNumber: string | null;
      policyNumber: string | null;
      status: PolicyStatus;
      customer: { idNumber: string | null; firstName: string | null };
    };

    let targetPolicy: RematchTarget | null = null;
    const candidateTargets = await this.prismaService.policy.findMany({
      where: {
        paymentAcNumber: { not: null },
        status: { not: PolicyStatus.TERMINATED },
      },
      select: {
        id: true,
        customerId: true,
        paymentAcNumber: true,
        policyNumber: true,
        status: true,
        customer: { select: { idNumber: true, firstName: true } },
      },
    });
    for (const p of candidateTargets) {
      if (this.normalizeAccountNumber(p.paymentAcNumber) === newAccount) {
        targetPolicy = p;
        break;
      }
    }

    let rematchedCount = 0;
    let rematchedTotalAmount = 0;
    let detachedTotalAmount = 0;

    await this.prismaService.$transaction(async (tx) => {
      for (const payment of payments) {
        const originalRef = payment.transactionReference;
        const renamedRef = `[d]${payment.id}-${originalRef}`;
        if (renamedRef.length > 50) {
          throw ValidationException.forField(
            'paymentIds',
            `Detached reference too long for payment ${payment.id}`
          );
        }

        await tx.policyPayment.update({
          where: { id: payment.id },
          data: {
            paymentStatus: PaymentStatus.DETACHED,
            detachedAt,
            detachedBy: params.detachedBy,
            details,
            transactionReference: renamedRef,
          },
        });
        detachedTotalAmount += Number(payment.amount);

        const ipn = ipnByRef.get(originalRef);
        if (ipn) {
          await tx.mpesaPaymentReportItem.update({
            where: { id: ipn.id },
            data: {
              accountNumber: newAccount,
              isMapped: false,
              isProcessed: true,
            },
          });
        }

        if (targetPolicy && targetPolicy.id !== policyId) {
          const existingOnTarget = await tx.policyPayment.findFirst({
            where: {
              transactionReference: originalRef,
              ...notDetachedPaymentWhere(),
            },
            select: { id: true },
          });
          if (existingOnTarget) {
            if (ipn) {
              await tx.mpesaPaymentReportItem.update({
                where: { id: ipn.id },
                data: {
                  accountNumber: targetPolicy.paymentAcNumber,
                  isMapped: true,
                  isProcessed: true,
                },
              });
            }
            continue;
          }

          const amount = Number(payment.amount);
          const compTime =
            payment.actualPaymentDate ??
            payment.expectedPaymentDate ??
            ipn?.completionTime ??
            detachedAt;

          await tx.policyPayment.create({
            data: {
              policyId: targetPolicy.id,
              paymentType: 'MPESA',
              transactionReference: originalRef,
              amount,
              accountNumber: targetPolicy.customer.idNumber,
              expectedPaymentDate: compTime,
              actualPaymentDate: compTime,
              details: `Admin rematch after detach from policy ${policyId}: ${reason}`.slice(
                0,
                500
              ),
              paymentStatus: PaymentStatus.COMPLETED,
              paymentSmsEnqueuedAt: new Date(),
            },
          });

          if (ipn) {
            await tx.mpesaPaymentReportItem.update({
              where: { id: ipn.id },
              data: {
                accountNumber: targetPolicy.paymentAcNumber,
                isMapped: true,
                isProcessed: true,
              },
            });
          }

          rematchedCount += 1;
          rematchedTotalAmount += amount;
        } else if (targetPolicy && targetPolicy.id === policyId) {
          // New account points back at same policy — leave unmapped after detach
          this.logger.warn(
            `[${correlationId}] Detach rematch account matches source policy ${policyId}; leaving IPN unmapped`
          );
        }
      }
    });

    let sourceLifecycleAction = 'noop';
    try {
      const result = await this.policyLifecycleService.recalculatePolicyLifecycleAfterPaidChange(
        policyId,
        correlationId
      );
      sourceLifecycleAction = result.action;
    } catch (lifecycleError) {
      this.logger.warn(
        `[${correlationId}] source lifecycle after detach failed for ${policyId}: ${
          lifecycleError instanceof Error ? lifecycleError.message : String(lifecycleError)
        }`
      );
      sourceLifecycleAction = 'lifecycle_error';
    }

    let targetLifecycleAction: string | null = null;
    if (targetPolicy && rematchedCount > 0 && targetPolicy.id !== policyId) {
      const wasPendingActivation = targetPolicy.status === PolicyStatus.PENDING_ACTIVATION;
      let lifecycleAction = 'noop';
      if (wasPendingActivation) {
        try {
          await this.policyService.activatePolicy(targetPolicy.id, correlationId);
          lifecycleAction = 'activated';
        } catch (activationError) {
          this.logger.error(
            `[${correlationId}] Rematch activation failed for policy ${targetPolicy.id}: ${
              activationError instanceof Error ? activationError.message : String(activationError)
            }`
          );
          lifecycleAction = 'activation_failed';
        }
      }

      if (!wasPendingActivation || lifecycleAction === 'activated') {
        try {
          const result = await this.policyLifecycleService.applyPaymentToPolicyLifecycle(
            targetPolicy.id,
            correlationId
          );
          if (lifecycleAction === 'activated' && result.action === 'noop') {
            // keep activated
          } else if (lifecycleAction !== 'activated') {
            lifecycleAction = result.action;
          } else if (result.action !== 'noop') {
            lifecycleAction = `activated_then_${result.action}`;
          }
        } catch (lifecycleError) {
          this.logger.warn(
            `[${correlationId}] target lifecycle after rematch failed for ${targetPolicy.id}: ${
              lifecycleError instanceof Error ? lifecycleError.message : String(lifecycleError)
            }`
          );
          if (lifecycleAction !== 'activated') {
            lifecycleAction = 'lifecycle_error';
          }
        }
      }
      targetLifecycleAction = lifecycleAction;
    }

    const rematchFound = targetPolicy != null && targetPolicy.id !== policyId;
    // If we found a match but rematched 0 (e.g. same policy), treat as not rematched for messaging
    const effectiveRematch = rematchFound && rematchedCount > 0;

    const detachSmsEnqueued = await this.enqueuePaymentDetachedSms({
      customerId: sourcePolicy.customerId,
      policyId: sourcePolicy.id,
      firstName: sourcePolicy.customer.firstName ?? '',
      policyNumber: sourcePolicy.policyNumber,
      paymentCount: payments.length,
      totalAmount: detachedTotalAmount,
      correlationId,
    });

    let rematchSmsEnqueued = false;
    if (effectiveRematch && targetPolicy) {
      rematchSmsEnqueued = await this.enqueuePaymentRemappedSms({
        customerId: targetPolicy.customerId,
        policyId: targetPolicy.id,
        firstName: targetPolicy.customer.firstName ?? '',
        policyNumber: targetPolicy.policyNumber,
        totalAmount: rematchedTotalAmount,
        correlationId,
      });
    }

    const parts = [
      `Detached ${payments.length} payment(s) totaling ${detachedTotalAmount}`,
      `source lifecycle=${sourceLifecycleAction}`,
      `detach SMS=${detachSmsEnqueued ? 'enqueued' : 'failed/skipped'}`,
    ];
    if (effectiveRematch && targetPolicy) {
      parts.push(
        `rematched ${rematchedCount} to policy ${targetPolicy.policyNumber ?? targetPolicy.id}`,
        `target lifecycle=${targetLifecycleAction}`,
        `rematch SMS=${rematchSmsEnqueued ? 'enqueued' : 'failed/skipped'}`
      );
    } else if (targetPolicy == null) {
      parts.push('no matching policy for new account number; IPNs left unmapped');
    }

    this.logger.log(`[${correlationId}] Detach payments on ${policyId}: ${parts.join('; ')}`);

    return {
      message: parts.join('. ') + '.',
      detachedCount: payments.length,
      detachedTotalAmount,
      sourceLifecycleAction,
      rematchFound: effectiveRematch,
      targetPolicyId: effectiveRematch && targetPolicy ? targetPolicy.id : null,
      targetPolicyNumber: effectiveRematch && targetPolicy ? targetPolicy.policyNumber : null,
      rematchedCount,
      rematchedTotalAmount,
      targetLifecycleAction,
      detachSmsEnqueued,
      rematchSmsEnqueued,
    };
  }

  private async enqueuePaymentDetachedSms(params: {
    customerId: string;
    policyId: string;
    firstName: string;
    policyNumber: string | null;
    paymentCount: number;
    totalAmount: number;
    correlationId: string;
  }): Promise<boolean> {
    try {
      const settings = await this.systemSettings.getSnapshot();
      await this.messagingService.enqueue({
        templateKey: 'payment_detached',
        customerId: params.customerId,
        policyId: params.policyId,
        placeholderValues: {
          first_name: params.firstName,
          payment_count: String(params.paymentCount),
          amount: formatSmsAmount(params.totalAmount, settings.defaultSystemCurrency),
          policy_number: params.policyNumber ?? '',
          general_support_number: settings.general_support_number ?? '',
        },
        correlationId: params.correlationId,
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `[${params.correlationId}] Failed to enqueue payment_detached SMS for policy ${params.policyId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return false;
    }
  }
}

