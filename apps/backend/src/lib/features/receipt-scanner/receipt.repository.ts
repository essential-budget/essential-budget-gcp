import { firestore } from 'firebase-admin';
import { 
  Receipt, 
  ReceiptCreate, 
  ReceiptUpdate,
  FIRESTORE_COLLECTIONS,
  BaseRepository,
  PaginationParams,
  PaginatedResponse,
  NotFoundError,
  ForbiddenError
} from '@my-eb-app/shared';

export class ReceiptRepository extends BaseRepository<Receipt, ReceiptCreate, ReceiptUpdate> {
  protected collection = FIRESTORE_COLLECTIONS.RECEIPTS;
  private db: firestore.Firestore;

  constructor(
    protected userId: string,
    db: firestore.Firestore
  ) {
    super();
    this.db = db;
  }

  async findById(id: string): Promise<Receipt | null> {
    const docRef = this.db
      .collection(FIRESTORE_COLLECTIONS.USERS)
      .doc(this.userId)
      .collection(this.collection)
      .doc(id);

    const doc = await docRef.get();

    if (!doc.exists) {
      return null;
    }

    const data = doc.data() as Receipt;
    
    if (!this.validateUserAccess(data)) {
      throw new ForbiddenError('Access denied to this receipt');
    }

    return {
      ...data,
      id: doc.id,
    };
  }

  async findAll(params?: PaginationParams): Promise<PaginatedResponse<Receipt>> {
    const collectionRef = this.db
      .collection(FIRESTORE_COLLECTIONS.USERS)
      .doc(this.userId)
      .collection(this.collection);

    let query = collectionRef.orderBy('createdAt', 'desc');

    if (params?.sortBy) {
      query = query.orderBy(params.sortBy, params.sortOrder || 'asc');
    }

    const snapshot = await query.get();
    const receipts: Receipt[] = [];

    snapshot.forEach((doc) => {
      const data = doc.data() as Receipt;
      receipts.push({
        ...data,
        id: doc.id,
      });
    });

    return this.applyPagination(receipts, params);
  }

  async create(data: ReceiptCreate): Promise<Receipt> {
    const timestamp = firestore.FieldValue.serverTimestamp();
    const id = this.db.collection('_').doc().id;

    const receipt: Receipt = {
      ...data,
      id,
      userId: this.userId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: data.status || 'pending',
    };

    const docRef = this.db
      .collection(FIRESTORE_COLLECTIONS.USERS)
      .doc(this.userId)
      .collection(this.collection)
      .doc(id);

    await docRef.set({
      ...receipt,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    return receipt;
  }

  async update(id: string, data: ReceiptUpdate): Promise<Receipt> {
    const existing = await this.findById(id);
    
    if (!existing) {
      throw new NotFoundError('Receipt');
    }

    const timestamp = firestore.FieldValue.serverTimestamp();
    const updatedData = {
      ...data,
      updatedAt: timestamp,
    };

    const docRef = this.db
      .collection(FIRESTORE_COLLECTIONS.USERS)
      .doc(this.userId)
      .collection(this.collection)
      .doc(id);

    await docRef.update(updatedData);

    return {
      ...existing,
      ...data,
      updatedAt: new Date().toISOString(),
    };
  }

  async delete(id: string): Promise<void> {
    const existing = await this.findById(id);
    
    if (!existing) {
      throw new NotFoundError('Receipt');
    }

    const docRef = this.db
      .collection(FIRESTORE_COLLECTIONS.USERS)
      .doc(this.userId)
      .collection(this.collection)
      .doc(id);

    await docRef.delete();
  }

  async findByDateRange(startDate: string, endDate: string): Promise<Receipt[]> {
    const collectionRef = this.db
      .collection(FIRESTORE_COLLECTIONS.USERS)
      .doc(this.userId)
      .collection(this.collection);

    const query = collectionRef
      .where('transactionDate', '>=', startDate)
      .where('transactionDate', '<=', endDate)
      .orderBy('transactionDate', 'desc');

    const snapshot = await query.get();
    const receipts: Receipt[] = [];

    snapshot.forEach((doc) => {
      const data = doc.data() as Receipt;
      receipts.push({
        ...data,
        id: doc.id,
      });
    });

    return receipts;
  }

  async findByBudgetId(budgetId: string): Promise<Receipt[]> {
    const collectionRef = this.db
      .collection(FIRESTORE_COLLECTIONS.USERS)
      .doc(this.userId)
      .collection(this.collection);

    const query = collectionRef
      .where('budgetId', '==', budgetId)
      .orderBy('transactionDate', 'desc');

    const snapshot = await query.get();
    const receipts: Receipt[] = [];

    snapshot.forEach((doc) => {
      const data = doc.data() as Receipt;
      receipts.push({
        ...data,
        id: doc.id,
      });
    });

    return receipts;
  }

  async updateStatus(id: string, status: Receipt['status']): Promise<Receipt> {
    return this.update(id, { status });
  }
}