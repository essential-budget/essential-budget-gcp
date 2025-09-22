export interface BaseEntity {
    id: string;
    createdAt: string;
    updatedAt: string;
}
export interface UserScoped {
    userId: string;
}
export interface ApiResponse<T> {
    success: boolean;
    data?: T;
    error?: ApiError;
    metadata?: Record<string, unknown>;
}
export interface ApiError {
    code: string;
    message: string;
    details?: unknown;
}
export interface PaginationParams {
    page: number;
    limit: number;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
}
export interface PaginatedResponse<T> {
    items: T[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
}
export interface FirestoreTimestamps {
    createdAt: any;
    updatedAt: any;
}
export interface SubscriptionTier {
    type: 'free' | 'premium';
    features: string[];
    limits: Record<string, number>;
}
export interface UserPreferences {
    aiProvider?: 'openai' | 'gemini';
    reasoningLevel?: 'low' | 'medium' | 'high';
    dataSharingConsent?: boolean;
    receiptAutoMatch?: boolean;
}
//# sourceMappingURL=index.d.ts.map