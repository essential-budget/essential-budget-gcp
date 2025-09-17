/**
 * Base Firestore Repository implementation with common CRUD operations
 */

import {
  Firestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  DocumentData,
  QuerySnapshot,
  DocumentSnapshot,
  CollectionReference,
  DocumentReference,
  WriteBatch,
} from 'firebase/firestore';
import { Repository } from './Repository';

export abstract class FirestoreRepository<T extends { id: string }>
  implements Repository<T>
{
  constructor(protected readonly firestore: Firestore) {}

  protected abstract getCollectionPath(): string;

  protected getCollectionRef(): CollectionReference {
    return collection(this.firestore, this.getCollectionPath());
  }

  protected getDocRef(id: string): DocumentReference {
    return doc(this.firestore, this.getCollectionPath(), id);
  }

  protected deserializeDoc(doc: DocumentSnapshot): T | null {
    if (!doc.exists()) return null;
    return { ...doc.data(), id: doc.id } as T;
  }

  protected deserializeQuerySnapshot(snapshot: QuerySnapshot): T[] {
    return snapshot.docs.map((doc) => (({
      ...doc.data(),
      id: doc.id
    }) as T));
  }

  async getAll(): Promise<T[]> {
    const snapshot = await getDocs(this.getCollectionRef());
    return this.deserializeQuerySnapshot(snapshot);
  }

  async getById(id: string): Promise<T | null> {
    const docSnap = await getDoc(this.getDocRef(id));
    return this.deserializeDoc(docSnap);
  }

  generateId(): string {
    // Get a reference to the collection first
    const collectionRef = this.getCollectionRef();
    // Then create a new document reference without an ID
    const newDocRef = doc(collectionRef);
    // Return the auto-generated ID
    return newDocRef.id;
  }

  async create(doc: T, batch?: WriteBatch): Promise<void> {
    const docToSave = { ...doc };

    // Generate new ID if not provided
    if (!docToSave.id) {
      docToSave.id = this.generateId();
    }

    if (batch) {
      batch.set(this.getDocRef(docToSave.id), this.serialize(docToSave));
    } else {
      await setDoc(this.getDocRef(docToSave.id), this.serialize(docToSave));
    }
  }

  async update(
    doc: Partial<T> & { id: string },
    batch?: WriteBatch,
  ): Promise<void> {
    if (batch) {
      batch.set(this.getDocRef(doc.id), this.serialize(doc), { merge: true });
    } else {
      await setDoc(this.getDocRef(doc.id), this.serialize(doc), {
        merge: true,
      });
    }
  }

  async delete(id: string, batch?: WriteBatch): Promise<void> {
    if (batch) {
      batch.delete(this.getDocRef(id));
    } else {
      await deleteDoc(this.getDocRef(id));
    }
  }

  dispose(): void {
    // No-op for Firestore repository as there are no resources to clean up
  }

  protected serialize(doc: Partial<T>): DocumentData {

    const data = { ...doc } as any;
    delete data.id;

    // Always remove children property as it's runtime-only
    delete data.children;

    // Remove undefined/null values
    Object.keys(data).forEach((key) => {
      if (data[key] === undefined || data[key] === null) {
        delete data[key];
      } else if (data[key] instanceof Date) {
        throw new Error(
          `Property "${key}" is a Date object. All dates must be Firestore Timestamps.`,
        );
      }
    });

    return data;
  }
}
