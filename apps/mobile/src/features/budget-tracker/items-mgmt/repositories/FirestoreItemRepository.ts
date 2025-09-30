import { FirestoreRepository } from '@/core/repositories/FirestoreRepository';
import { ItemRepository } from './ItemRepository';
import { AccountRepository } from '../../accounts-mgmt/repositories/AccountRepository';
import { CategoryRepository } from '../../categories-mgmt/repositories/CategoryRepository';
import {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  Firestore,
  WriteBatch,
  doc,
  query,
  where,
  getDocs,
  onSnapshot,
  orderBy,
  DocumentSnapshot,
  writeBatch,
} from 'firebase/firestore';
import { BehaviorSubject, Subscription } from 'rxjs';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class FirestoreItemRepository
  extends FirestoreRepository<Item>
  implements ItemRepository
{
  private userId?: string;
  private budgetId?: string;
  private accounts: Account[] = [];
  private categories: Category[] = [];
  private readonly itemsSubject = new BehaviorSubject<Item[] | null>(null);
  private readonly selectedItemSubject = new BehaviorSubject<Item | null>(null);
  private unsubscribeItems?: () => void;
  private accountsSubscription?: Subscription;
  private categoriesSubscription?: Subscription;

  public readonly items$ = this.itemsSubject.asObservable();
  public readonly selectedItem$ = this.selectedItemSubject.asObservable();

  constructor(
    protected readonly firestore: Firestore,
    private readonly accountRepository: AccountRepository,
    private readonly categoryRepository: CategoryRepository,
  ) {
    super(firestore);

    this.accountsSubscription = this.accountRepository.accounts$.subscribe(
      (accounts) => {
        this.accounts = accounts ?? [];
        this.refreshItems();
      },
    );

    this.categoriesSubscription = this.categoryRepository.categories$.subscribe(
      (categories) => {
        this.categories = categories ?? [];
        this.refreshItems();
      },
    );
  }

  private async refreshItems(): Promise<void> {
    if (!this.budgetId || !this.accounts.length || !this.categories.length) {
      return;
    }

    // If we don't have any items yet, do initial load
    if ((this.itemsSubject.value ?? []).length === 0) {
      await this.loadItems();
      return;
    }

    // Otherwise just update references
    const updatedItems = (this.itemsSubject.value ?? []).map((item) => {
      const account = this.accounts.find((a) => a.id === item.act);
      const category = this.categories.find((c) => c.id === item.cat);

      if (!account || !category) {
        console.warn(`Unable to resolve references for item ${item.id}`);
        return item;
      }

      return {
        ...item,
        account,
        category,
      };
    });

    this.itemsSubject.next(updatedItems);

    // Update selected item if it exists
    const selectedItem = this.selectedItemSubject.value;
    if (selectedItem) {
      const updatedItem = updatedItems.find((i) => i.id === selectedItem.id);
      if (updatedItem !== selectedItem) {
        this.selectedItemSubject.next(updatedItem || null);
      }
    }
  }

  private initialize(): void {
    // Unsubscribe from current Firestore subscription
    this.unsubscribeItems?.();

    this.userId = '';
    this.budgetId = '';
    this.itemsSubject.next(null);
    this.selectedItemSubject.next(null);
  }

  private validateReferenceData(): void {
    if (!this.accounts.length || !this.categories.length) {
      throw new Error('Account and Category data not available');
    }
  }

  protected getCollectionPath(): string {
    if (!this.userId) {
      throw new Error('User ID not set.');
    }
    if (!this.budgetId) {
      throw new Error('Budget ID not set.');
    }
    return `users/${this.userId}/budgets/${this.budgetId}/items`;
  }

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.initialize();
    this.userId = userId;
    if (budgetId) {
      this.budgetId = budgetId;
      // Don't load items immediately - wait for accounts and categories
      // The refreshItems() method will load items when accounts/categories are ready
    }
  }

  async getItems(): Promise<Item[]> {
    this.validateReferenceData();

    const itemsQuery = query(this.getCollectionRef(), orderBy('sort'));

    const snapshot = await getDocs(itemsQuery);
    return snapshot.docs
      .map((doc) => this.deserializeDoc(doc))
      .filter((item): item is Item => item !== null);
  }

  async getByAccountId(accountId: string): Promise<Item[]> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    this.validateReferenceData();

    const itemsQuery = query(
      this.getCollectionRef(),
      where('act', '==', accountId),
    );

    const snapshot = await getDocs(itemsQuery);
    return snapshot.docs
      .map((doc) => this.deserializeDoc(doc))
      .filter((item): item is Item => item !== null);
  }

  async getByCategoryId(categoryId: string): Promise<Item[]> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    this.validateReferenceData();

    const itemsQuery = query(
      this.getCollectionRef(),
      where('cat', '==', categoryId),
    );

    const snapshot = await getDocs(itemsQuery);
    return snapshot.docs
      .map((doc) => this.deserializeDoc(doc))
      .filter((item): item is Item => item !== null);
  }

  async loadItems(): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    this.validateReferenceData();

    this.unsubscribeItems?.();

    const itemsQuery = query(this.getCollectionRef(), orderBy('sort'));

    this.unsubscribeItems = onSnapshot(
      itemsQuery,
      (snapshot) => {
        const items = snapshot.docs
          .map((doc) => this.deserializeDoc(doc))
          .filter((item): item is Item => item !== null);

        this.itemsSubject.next(items);

        // Update selected item if it changed
        const selectedItem = this.selectedItemSubject.value;
        if (selectedItem) {
          const updatedItem = items.find((i) => i.id === selectedItem.id);
          if (updatedItem !== selectedItem) {
            this.selectedItemSubject.next(updatedItem || null);
          }
        }
      },
      (error) => {
        console.error('Items subscription error:', error);
        this.itemsSubject.next([]);
      },
    );
  }

  async saveItem(
    item: Item,
    batch?: WriteBatch,
    select: boolean = false,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    this.validateReferenceData();

    if (!item.cat || !item.act) {
      throw new Error('Item must have both category and account references');
    }

    if (!item.id) {
      item.bgt = this.budgetId;
      item.sort = (this.itemsSubject.value ?? []).length + 1;
      removeUndefined(item);
      for (const sch of item.sch) {
        removeUndefined(sch);
      }
      await this.create(item, batch);
    } else {
      removeUndefined(item);
      removeUndefined(item);
      for (const sch of item.sch) {
        removeUndefined(sch);
      }
      await this.update(item, batch);
    }

    if (select) {
      if (batch) {
        throw new Error('Cannot select an item set in a batch.');
      }
      this.selectItem(item.id);
    }
  }

  selectItem(itemId: string | null): void {
    if (!itemId) {
      this.selectedItemSubject.next(null);
      return;
    }

    const item = (this.itemsSubject.value ?? []).find((i) => i.id === itemId);
    this.selectedItemSubject.next(item || null);
  }

  async reorder(itemId: string, newPosition: number): Promise<void> {
    this.validateReferenceData();

    const items = [...(this.itemsSubject.value ?? [])];
    const item = items.find((i) => i.id === itemId);

    if (item) {
      const oldPosition = items.indexOf(item);
      items.splice(oldPosition, 1);
      items.splice(newPosition, 0, item);

      const batch = writeBatch(this.firestore);
      for (let i = 0; i < items.length; i++) {
        const itm = items[i];
        if (itm.sort !== i + 1) {
          itm.sort = i + 1;
          batch.set(doc(this.getCollectionRef(), itm.id), this.serialize(itm), {
            merge: true,
          });
        }
      }
      await batch.commit();
    }
  }

  async updateAccountReferences(
    oldAccountId: string,
    newAccountId?: string,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    this.validateReferenceData();

    if (!newAccountId) {
      throw new Error('New account ID is required');
    }

    const newAccount = this.accounts.find((a) => a.id === newAccountId);
    if (!newAccount) {
      throw new Error(`Account ${newAccountId} not found`);
    }

    const items = await this.getByAccountId(oldAccountId);
    if (items.length === 0) return;

    const batch = writeBatch(this.firestore);
    for (const item of items) {
      item.act = newAccountId;
      item.account = newAccount;
      batch.set(doc(this.getCollectionRef(), item.id), this.serialize(item), {
        merge: true,
      });
    }
    await batch.commit();

    // Refresh items to update all subscribers with the new account references
    await this.refreshItems();
  }

  async updateCategoryReferences(
    oldCategoryId: string,
    newCategoryId?: string,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    this.validateReferenceData();

    if (!newCategoryId) {
      throw new Error('New category ID is required');
    }

    const newCategory = this.categories.find((c) => c.id === newCategoryId);
    if (!newCategory) {
      throw new Error(`Category ${newCategoryId} not found`);
    }

    const items = await this.getByCategoryId(oldCategoryId);
    if (items.length === 0) return;

    const batch = writeBatch(this.firestore);
    for (const item of items) {
      item.cat = newCategoryId;
      item.category = newCategory;
      batch.set(doc(this.getCollectionRef(), item.id), this.serialize(item), {
        merge: true,
      });
    }
    await batch.commit();

    // Refresh items to update all subscribers with the new category references
    await this.refreshItems();
  }

  getSelectedItem(): Item | null {
    return this.selectedItemSubject.value;
  }

  protected override serialize(item: Partial<Item>): Record<string, unknown> {
    if (!item.cat || !item.act) {
      throw new Error('Item must have both category and account references');
    }

    // The item already has act and cat as IDs, no need to extract from objects
    // Remove any undefined properties that might have been added
    const { account, category, ...data } = item as any;

    // act and cat are already set as string IDs in the item
    // No need to reassign them

    return super.serialize(data);
  }

  protected override deserializeDoc(doc: DocumentSnapshot): Item | null {
    if (!doc.exists()) return null;

    const data = doc.data();
    const item = {
      ...data,
      id: doc.id,
    } as Item;

    const account = this.accounts.find((a) => a.id === item.act);
    const category = this.categories.find((c) => c.id === item.cat);

    if (!account || !category) {
      throw new Error(`Unable to resolve references for item ${item.id}`);
    }

    item.account = account;
    item.category = category;

    if (item.sch) {
      item.sch = item.sch.map((schedule) => ({
        ...schedule,
      }));
    }

    // Ensure txHsh array is properly loaded (it contains Timestamp objects)
    if (!item.txHsh || !Array.isArray(item.txHsh)) {
      // Initialize as empty array if not present
      item.txHsh = [];
    }
    // The txHsh array should already be properly deserialized by Firestore SDK

    return item;
  }

  override dispose(): void {
    this.unsubscribeItems?.();
    this.accountsSubscription?.unsubscribe();
    this.categoriesSubscription?.unsubscribe();
    this.itemsSubject.complete();
    this.selectedItemSubject.complete();
  }
}
