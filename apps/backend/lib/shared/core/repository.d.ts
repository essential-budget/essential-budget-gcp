import { PaginationParams, PaginatedResponse } from '../types';
export interface Repository<T, CreateDTO = Partial<T>, UpdateDTO = Partial<T>> {
    findById(id: string): Promise<T | null>;
    findAll(params?: PaginationParams): Promise<PaginatedResponse<T>>;
    create(data: CreateDTO): Promise<T>;
    update(id: string, data: UpdateDTO): Promise<T>;
    delete(id: string): Promise<void>;
}
export declare abstract class BaseRepository<T, CreateDTO = Partial<T>, UpdateDTO = Partial<T>> implements Repository<T, CreateDTO, UpdateDTO> {
    protected abstract collection: string;
    protected abstract userId: string;
    abstract findById(id: string): Promise<T | null>;
    abstract findAll(params?: PaginationParams): Promise<PaginatedResponse<T>>;
    abstract create(data: CreateDTO): Promise<T>;
    abstract update(id: string, data: UpdateDTO): Promise<T>;
    abstract delete(id: string): Promise<void>;
    protected validateUserAccess(document: any): boolean;
    protected applyPagination<T>(items: T[], params?: PaginationParams): PaginatedResponse<T>;
}
//# sourceMappingURL=repository.d.ts.map