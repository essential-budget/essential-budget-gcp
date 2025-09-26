import { getFirestore } from 'firebase-admin/firestore';
import type { Budget, CreateBudgetDto, UpdateBudgetDto } from '@my-eb-app/shared';

// Legacy Firestore service for gradual migration
export class FirestoreBudgetService {
  private firestore = getFirestore();

  async findByUserId(userId: string): Promise<Budget[]> {
    const snapshot = await this.firestore
      .collection('users')
      .doc(userId)
      .collection('budgets')
      .get();

    return snapshot.docs.map(doc => {
      const data = doc.data();
      return {
        id: doc.id,
        user_id: userId,
        name: data.name,
        description: data.description,
        amount: data.amount,
        currency: data.currency || 'USD',
        period: data.period || 'monthly',
        start_date: data.startDate?.toDate(),
        end_date: data.endDate?.toDate(),
        color: data.color,
        icon: data.icon,
        is_active: data.isActive ?? true,
        metadata: data.metadata,
        created_at: data.createdAt?.toDate(),
        updated_at: data.updatedAt?.toDate(),
      } as Budget;
    });
  }

  async findById(userId: string, budgetId: string): Promise<Budget | null> {
    const doc = await this.firestore
      .collection('users')
      .doc(userId)
      .collection('budgets')
      .doc(budgetId)
      .get();

    if (!doc.exists) return null;

    const data = doc.data()!;
    return {
      id: doc.id,
      user_id: userId,
      name: data.name,
      description: data.description,
      amount: data.amount,
      currency: data.currency || 'USD',
      period: data.period || 'monthly',
      start_date: data.startDate?.toDate(),
      end_date: data.endDate?.toDate(),
      color: data.color,
      icon: data.icon,
      is_active: data.isActive ?? true,
      metadata: data.metadata,
      created_at: data.createdAt?.toDate(),
      updated_at: data.updatedAt?.toDate(),
    } as Budget;
  }

  async create(userId: string, data: CreateBudgetDto): Promise<Budget> {
    const docRef = await this.firestore
      .collection('users')
      .doc(userId)
      .collection('budgets')
      .add({
        ...data,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

    const doc = await docRef.get();
    const docData = doc.data()!;

    return {
      id: doc.id,
      user_id: userId,
      ...docData,
    } as Budget;
  }

  async update(userId: string, budgetId: string, data: UpdateBudgetDto): Promise<Budget | null> {
    const docRef = this.firestore
      .collection('users')
      .doc(userId)
      .collection('budgets')
      .doc(budgetId);

    await docRef.update({
      ...data,
      updatedAt: new Date(),
    });

    return this.findById(userId, budgetId);
  }

  async delete(userId: string, budgetId: string): Promise<boolean> {
    await this.firestore
      .collection('users')
      .doc(userId)
      .collection('budgets')
      .doc(budgetId)
      .delete();

    return true;
  }
}