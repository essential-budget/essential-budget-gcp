export class BaseRepository {
    validateUserAccess(document) {
        return document?.userId === this.userId;
    }
    applyPagination(items, params) {
        const page = params?.page || 1;
        const limit = params?.limit || 10;
        const startIndex = (page - 1) * limit;
        const endIndex = startIndex + limit;
        const paginatedItems = items.slice(startIndex, endIndex);
        return {
            items: paginatedItems,
            total: items.length,
            page,
            limit,
            totalPages: Math.ceil(items.length / limit),
        };
    }
}
