import { db as firestore } from '@/core/config/firebase-config';
import { collection, query, where, getDocs, writeBatch, Timestamp } from 'firebase/firestore';
import { auditLogger, AuditAction } from './AuditLogger';

interface RetentionPolicy {
  collectionName: string;
  retentionPeriod: number | null; // null means keep forever
  timestampField: string;
  description: string;
}

class DataRetentionServiceImpl {
  private readonly RETENTION_POLICIES: RetentionPolicy[] = [
    {
      collectionName: 'bank_statements',
      retentionPeriod: 0, // Immediate deletion - never store
      timestampField: 'uploadedAt',
      description: 'Bank statements are never stored'
    },
    {
      collectionName: 'ai_sessions',
      retentionPeriod: 30 * 24 * 60 * 60 * 1000, // 30 days
      timestampField: 'lastActivity',
      description: 'AI chat sessions retained for 30 days'
    },
    {
      collectionName: 'audit_logs',
      retentionPeriod: 365 * 24 * 60 * 60 * 1000, // 1 year
      timestampField: 'timestamp',
      description: 'Audit logs retained for 1 year for compliance'
    },
    {
      collectionName: 'rate_limits',
      retentionPeriod: 2 * 24 * 60 * 60 * 1000, // 2 days
      timestampField: 'updatedAt',
      description: 'Rate limit records retained for 2 days'
    },
    {
      collectionName: 'legal_consents',
      retentionPeriod: null, // Keep forever
      timestampField: 'createdAt',
      description: 'Legal consents kept indefinitely for compliance'
    },
    {
      collectionName: 'users',
      retentionPeriod: null, // Until deletion requested
      timestampField: 'createdAt',
      description: 'User accounts retained until deletion requested'
    }
  ];

  /**
   * Clean up expired data based on retention policies
   * This should be called from a scheduled function or cron job
   */
  async cleanupExpiredData(): Promise<void> {
    console.log('Starting data retention cleanup...');
    
    for (const policy of this.RETENTION_POLICIES) {
      if (policy.retentionPeriod === null) {
        // Skip collections that should be kept forever
        continue;
      }
      
      if (policy.retentionPeriod === 0) {
        // These should never be stored in the first place
        await this.ensureCollectionEmpty(policy.collectionName);
        continue;
      }
      
      await this.cleanupCollection(policy);
    }
    
    console.log('Data retention cleanup completed');
  }

  /**
   * Clean up a specific collection based on its retention policy
   */
  private async cleanupCollection(policy: RetentionPolicy): Promise<void> {
    if (!policy.retentionPeriod) return;
    
    try {
      const cutoffTime = Date.now() - policy.retentionPeriod;
      
      const q = query(
        collection(firestore, policy.collectionName),
        where(policy.timestampField, '<', cutoffTime)
      );
      
      const querySnapshot = await getDocs(q);
      
      if (querySnapshot.empty) {
        console.log(`No expired documents in ${policy.collectionName}`);
        return;
      }
      
      // Delete in batches (Firestore limit is 500 per batch)
      const batch = writeBatch(firestore);
      let deleteCount = 0;
      
      querySnapshot.forEach((doc) => {
        batch.delete(doc.ref);
        deleteCount++;
        
        // Commit batch if we reach the limit
        if (deleteCount === 500) {
          batch.commit();
          deleteCount = 0;
        }
      });
      
      // Commit any remaining deletes
      if (deleteCount > 0) {
        await batch.commit();
      }
      
      console.log(`Deleted ${querySnapshot.size} expired documents from ${policy.collectionName}`);
      
      // Log the cleanup action
      await auditLogger.log({
        userId: 'system',
        action: 'data_retention_cleanup',
        timestamp: Date.now(),
        metadata: {
          collection: policy.collectionName,
          documentsDeleted: querySnapshot.size
        }
      });
    } catch (error) {
      console.error(`Error cleaning up ${policy.collectionName}:`, error);
    }
  }

  /**
   * Ensure a collection that should never store data is empty
   */
  private async ensureCollectionEmpty(collectionName: string): Promise<void> {
    try {
      const querySnapshot = await getDocs(collection(firestore, collectionName));
      
      if (!querySnapshot.empty) {
        console.warn(`WARNING: ${collectionName} should be empty but contains ${querySnapshot.size} documents`);
        
        // Delete all documents immediately
        const batch = writeBatch(firestore);
        querySnapshot.forEach((doc) => {
          batch.delete(doc.ref);
        });
        await batch.commit();
        
        // Log security incident
        await auditLogger.log({
          userId: 'system',
          action: AuditAction.SUSPICIOUS_ACTIVITY,
          timestamp: Date.now(),
          metadata: {
            issue: `${collectionName} contained data when it should be empty`,
            documentsDeleted: querySnapshot.size
          }
        });
      }
    } catch (error) {
      console.error(`Error checking ${collectionName}:`, error);
    }
  }

  /**
   * Process bank statement in memory only - NEVER store
   * This is a placeholder for the actual implementation
   */
  async processBankStatement(file: File): Promise<{ 
    transactions: any[]; 
    metadata: { processedAt: number; fileSize: number } 
  }> {
    // CRITICAL: Process in memory only
    // Never save to disk or database
    
    if (file.size > 2 * 1024 * 1024) {
      throw new Error('File size exceeds 2MB limit');
    }
    
    // Process the file in memory
    const fileContent = await this.readFileInMemory(file);
    
    // Parse and analyze (implementation would go here)
    const transactions = this.parseTransactions(fileContent);
    
    // Return results immediately
    // Let garbage collection handle cleanup
    return {
      transactions,
      metadata: {
        processedAt: Date.now(),
        fileSize: file.size
      }
    };
  }

  /**
   * Read file content in memory without storing
   */
  private async readFileInMemory(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsText(file);
    });
  }

  /**
   * Parse transactions from file content
   * This is a placeholder - actual implementation would parse CSV/PDF
   */
  private parseTransactions(content: string): any[] {
    // Placeholder implementation
    // Actual implementation would parse bank statement format
    return [];
  }

  /**
   * Handle user data deletion request (GDPR/CCPA compliance)
   */
  async handleUserDeletionRequest(userId: string): Promise<void> {
    console.log(`Processing deletion request for user ${userId}`);
    
    // Collections to delete user data from
    const collectionsToClean = [
      'users',
      'budgets',
      'legal_consents',
      'ai_sessions',
      'audit_logs' // Keep anonymized version for compliance
    ];
    
    for (const collectionName of collectionsToClean) {
      try {
        if (collectionName === 'audit_logs') {
          // Anonymize audit logs instead of deleting
          await this.anonymizeAuditLogs(userId);
        } else {
          // Delete user data from collection
          const q = query(
            collection(firestore, collectionName),
            where('userId', '==', userId)
          );
          
          const querySnapshot = await getDocs(q);
          const batch = writeBatch(firestore);
          
          querySnapshot.forEach((doc) => {
            batch.delete(doc.ref);
          });
          
          await batch.commit();
          console.log(`Deleted ${querySnapshot.size} documents from ${collectionName}`);
        }
      } catch (error) {
        console.error(`Error deleting from ${collectionName}:`, error);
      }
    }
    
    // Log the deletion
    await auditLogger.log({
      userId: 'anonymized',
      action: 'user_data_deleted',
      timestamp: Date.now(),
      metadata: {
        originalUserId: 'redacted'
      }
    });
  }

  /**
   * Anonymize audit logs for a deleted user
   */
  private async anonymizeAuditLogs(userId: string): Promise<void> {
    const q = query(
      collection(firestore, 'audit_logs'),
      where('userId', '==', userId)
    );
    
    const querySnapshot = await getDocs(q);
    const batch = writeBatch(firestore);
    
    querySnapshot.forEach((doc) => {
      batch.update(doc.ref, {
        userId: 'deleted_user',
        metadata: {} // Clear any potentially identifying metadata
      });
    });
    
    await batch.commit();
    console.log(`Anonymized ${querySnapshot.size} audit log entries`);
  }

  /**
   * Get retention policy for a collection
   */
  getRetentionPolicy(collectionName: string): RetentionPolicy | undefined {
    return this.RETENTION_POLICIES.find(p => p.collectionName === collectionName);
  }

  /**
   * Check if data should be retained
   */
  shouldRetainData(collectionName: string, createdAt: number): boolean {
    const policy = this.getRetentionPolicy(collectionName);
    if (!policy) return true; // Default to keeping if no policy
    
    if (policy.retentionPeriod === null) return true; // Keep forever
    if (policy.retentionPeriod === 0) return false; // Never keep
    
    const age = Date.now() - createdAt;
    return age < policy.retentionPeriod;
  }
}

export const DataRetentionService = new DataRetentionServiceImpl();