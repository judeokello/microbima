import { Injectable, Logger } from '@nestjs/common';
import { ConfigurationService } from '../../config/configuration.service';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * Service for managing requisition document storage.
 *
 * Storage strategy:
 * - Local filesystem (development): storage/requisition-documents/
 * - Supabase Storage (staging/production): requisition-documents bucket
 *
 * File path pattern: {submissionId}/{fileId}
 * Download: Signed URL with ~300 second TTL (5 minutes)
 *
 * Mirrors messaging attachment service pattern.
 */
@Injectable()
export class RequisitionStorageService {
  private readonly logger = new Logger(RequisitionStorageService.name);
  private supabase: SupabaseClient | null = null;
  private isLocalMode: boolean;
  private localStoragePath: string;

  constructor(private readonly config: ConfigurationService) {
    this.isLocalMode = process.env.NODE_ENV === 'development';

    if (this.isLocalMode) {
      // Local filesystem storage (dev only)
      this.localStoragePath = path.join(
        process.cwd(),
        'storage',
        'requisition-documents'
      );
      this.logger.log(
        `📁 Using local filesystem storage for requisition documents (path: ${this.localStoragePath})`
      );
    } else {
      // Supabase Storage (staging/production)
      const supabaseUrl = this.config.supabaseUrl;
      const supabaseServiceKey = this.config.supabaseServiceRoleKey;

      if (!supabaseUrl || !supabaseServiceKey) {
        this.logger.warn(
          'Supabase credentials missing. Requisition document storage will fail in non-dev environment.'
        );
      } else {
        this.supabase = createClient(supabaseUrl, supabaseServiceKey);
        this.logger.log('☁️  Using Supabase Storage for requisition documents');
      }
    }
  }

  /**
   * Upload a requisition document to storage.
   *
   * @param submissionId - Submission record ID
   * @param fileId - File record ID (UUID)
   * @param fileName - Original file name
   * @param fileBuffer - File contents
   * @returns Storage path
   * @throws Error if upload fails
   */
  async uploadFile(
    submissionId: string,
    fileId: string,
    fileName: string,
    fileBuffer: Buffer
  ): Promise<string> {
    const storagePath = `${submissionId}/${fileId}`;

    if (this.isLocalMode) {
      // Local filesystem storage
      const fullPath = path.join(this.localStoragePath, storagePath);
      const dirPath = path.dirname(fullPath);

      try {
        // Ensure directory exists
        await fs.mkdir(dirPath, { recursive: true });

        // Write file
        await fs.writeFile(fullPath, fileBuffer);

        this.logger.log(
          `✅ Uploaded requisition document locally: ${storagePath} (size=${fileBuffer.length} bytes)`
        );

        return storagePath;
      } catch (error) {
        this.logger.error(
          `Failed to upload requisition document locally: ${storagePath}`,
          error
        );
        throw new Error(`Local storage upload failed: ${error}`);
      }
    } else {
      // Supabase Storage
      if (!this.supabase) {
        throw new Error('Supabase client not initialized');
      }

      const bucketName = this.config.messaging.supabaseRequisitionDocumentsBucket;

      try {
        const { error } = await this.supabase.storage
          .from(bucketName)
          .upload(storagePath, fileBuffer, {
            contentType: this.getMimeType(fileName),
            upsert: false,
          });

        if (error) {
          throw error;
        }

        this.logger.log(
          `✅ Uploaded requisition document to Supabase: ${storagePath} (size=${fileBuffer.length} bytes)`
        );

        return storagePath;
      } catch (error) {
        this.logger.error(
          `Failed to upload requisition document to Supabase: ${storagePath}`,
          error
        );
        throw new Error(`Supabase storage upload failed: ${error}`);
      }
    }
  }

  /**
   * Generate a signed URL for downloading a requisition document.
   *
   * TTL: ~300 seconds (5 minutes)
   *
   * @param storagePath - Storage path ({submissionId}/{fileId})
   * @returns Signed URL for download
   * @throws Error if URL generation fails
   */
  async getSignedUrl(storagePath: string): Promise<string> {
    if (this.isLocalMode) {
      // For local mode, return a placeholder URL or file path
      // In a real implementation, you might serve this via a local endpoint
      const fullPath = path.join(this.localStoragePath, storagePath);
      return `file://${fullPath}`;
    } else {
      // Supabase Storage signed URL
      if (!this.supabase) {
        throw new Error('Supabase client not initialized');
      }

      const bucketName = this.config.messaging.supabaseRequisitionDocumentsBucket;
      const expiresIn = 300; // 5 minutes

      try {
        const { data, error } = await this.supabase.storage
          .from(bucketName)
          .createSignedUrl(storagePath, expiresIn);

        if (error || !data) {
          throw error || new Error('Failed to create signed URL');
        }

        return data.signedUrl;
      } catch (error) {
        this.logger.error(`Failed to create signed URL for: ${storagePath}`, error);
        throw new Error(`Signed URL generation failed: ${error}`);
      }
    }
  }

  /**
   * Delete a requisition document from storage.
   *
   * @param storagePath - Storage path ({submissionId}/{fileId})
   * @throws Error if deletion fails
   */
  async deleteFile(storagePath: string): Promise<void> {
    if (this.isLocalMode) {
      // Local filesystem deletion
      const fullPath = path.join(this.localStoragePath, storagePath);

      try {
        await fs.unlink(fullPath);
        this.logger.log(`🗑️  Deleted requisition document locally: ${storagePath}`);
      } catch (error) {
        this.logger.error(`Failed to delete requisition document locally: ${storagePath}`, error);
        throw new Error(`Local storage deletion failed: ${error}`);
      }
    } else {
      // Supabase Storage deletion
      if (!this.supabase) {
        throw new Error('Supabase client not initialized');
      }

      const bucketName = this.config.messaging.supabaseRequisitionDocumentsBucket;

      try {
        const { error } = await this.supabase.storage.from(bucketName).remove([storagePath]);

        if (error) {
          throw error;
        }

        this.logger.log(`🗑️  Deleted requisition document from Supabase: ${storagePath}`);
      } catch (error) {
        this.logger.error(`Failed to delete requisition document from Supabase: ${storagePath}`, error);
        throw new Error(`Supabase storage deletion failed: ${error}`);
      }
    }
  }

  /**
   * Get MIME type from file name.
   */
  private getMimeType(fileName: string): string {
    const ext = fileName.toLowerCase().split('.').pop();
    switch (ext) {
      case 'pdf':
        return 'application/pdf';
      case 'jpg':
      case 'jpeg':
        return 'image/jpeg';
      case 'png':
        return 'image/png';
      case 'webp':
        return 'image/webp';
      default:
        return 'application/octet-stream';
    }
  }

  /**
   * Validate file type and size.
   * FR-007: Only PDF, JPEG, PNG, WebP; max 10MB
   */
  validateFile(fileName: string, sizeBytes: number): { valid: boolean; error?: string } {
    const allowedExtensions = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
    const ext = fileName.toLowerCase().split('.').pop();

    if (!ext || !allowedExtensions.includes(ext)) {
      return {
        valid: false,
        error: 'Only PDF, JPEG, PNG, and WebP files are allowed (FR-007)',
      };
    }

    const maxSizeBytes = 10 * 1024 * 1024; // 10 MB
    if (sizeBytes > maxSizeBytes) {
      return {
        valid: false,
        error: 'File size must not exceed 10 MB (FR-007)',
      };
    }

    return { valid: true };
  }
}
