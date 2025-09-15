import { ConnectorConfig, DataConnect, QueryRef, QueryPromise, MutationRef, MutationPromise } from 'firebase/data-connect';

export const connectorConfig: ConnectorConfig;

export type TimestampString = string;
export type UUIDString = string;
export type Int64String = string;
export type DateString = string;




export interface CommunityPrice_Key {
  id: UUIDString;
  __typename?: 'CommunityPrice_Key';
}

export interface CreateGroceryListData {
  groceryList_insert: GroceryList_Key;
}

export interface CreateGroceryListVariables {
  userId: string;
  name: string;
}

export interface CreateReceiptData {
  receipt_insert: Receipt_Key;
}

export interface CreateReceiptVariables {
  userId: string;
  merchant: string;
  transactionDate: DateString;
  total: number;
  imageUrl: string;
  ocrText?: string | null;
}

export interface GetActiveGroceryListsData {
  groceryLists: ({
    id: UUIDString;
    name: string;
    status: string;
  } & GroceryList_Key)[];
}

export interface GetActiveGroceryListsVariables {
  userId: string;
}

export interface GetCommunityPricesData {
  communityPrices: ({
    productNormalized: string;
    price: number;
    merchant: string;
    state: string;
    scannedDate: DateString;
  })[];
}

export interface GetCommunityPricesVariables {
  product: string;
  state: string;
}

export interface GetUserReceiptsData {
  receipts: ({
    id: UUIDString;
    merchant: string;
    transactionDate: DateString;
    total: number;
    imageUrl: string;
  } & Receipt_Key)[];
}

export interface GetUserReceiptsVariables {
  userId: string;
}

export interface GroceryListItem_Key {
  id: UUIDString;
  __typename?: 'GroceryListItem_Key';
}

export interface GroceryList_Key {
  id: UUIDString;
  __typename?: 'GroceryList_Key';
}

export interface ReceiptItem_Key {
  id: UUIDString;
  __typename?: 'ReceiptItem_Key';
}

export interface Receipt_Key {
  id: UUIDString;
  __typename?: 'Receipt_Key';
}

export interface StoreLocation_Key {
  id: UUIDString;
  __typename?: 'StoreLocation_Key';
}

export interface SubmitCommunityPriceData {
  communityPrice_insert: CommunityPrice_Key;
}

export interface SubmitCommunityPriceVariables {
  productNormalized: string;
  price: number;
  merchant: string;
  state: string;
  scannedDate: DateString;
}

interface CreateReceiptRef {
  /* Allow users to create refs without passing in DataConnect */
  (vars: CreateReceiptVariables): MutationRef<CreateReceiptData, CreateReceiptVariables>;
  /* Allow users to pass in custom DataConnect instances */
  (dc: DataConnect, vars: CreateReceiptVariables): MutationRef<CreateReceiptData, CreateReceiptVariables>;
  operationName: string;
}
export const createReceiptRef: CreateReceiptRef;

export function createReceipt(vars: CreateReceiptVariables): MutationPromise<CreateReceiptData, CreateReceiptVariables>;
export function createReceipt(dc: DataConnect, vars: CreateReceiptVariables): MutationPromise<CreateReceiptData, CreateReceiptVariables>;

interface GetUserReceiptsRef {
  /* Allow users to create refs without passing in DataConnect */
  (vars: GetUserReceiptsVariables): QueryRef<GetUserReceiptsData, GetUserReceiptsVariables>;
  /* Allow users to pass in custom DataConnect instances */
  (dc: DataConnect, vars: GetUserReceiptsVariables): QueryRef<GetUserReceiptsData, GetUserReceiptsVariables>;
  operationName: string;
}
export const getUserReceiptsRef: GetUserReceiptsRef;

export function getUserReceipts(vars: GetUserReceiptsVariables): QueryPromise<GetUserReceiptsData, GetUserReceiptsVariables>;
export function getUserReceipts(dc: DataConnect, vars: GetUserReceiptsVariables): QueryPromise<GetUserReceiptsData, GetUserReceiptsVariables>;

interface CreateGroceryListRef {
  /* Allow users to create refs without passing in DataConnect */
  (vars: CreateGroceryListVariables): MutationRef<CreateGroceryListData, CreateGroceryListVariables>;
  /* Allow users to pass in custom DataConnect instances */
  (dc: DataConnect, vars: CreateGroceryListVariables): MutationRef<CreateGroceryListData, CreateGroceryListVariables>;
  operationName: string;
}
export const createGroceryListRef: CreateGroceryListRef;

export function createGroceryList(vars: CreateGroceryListVariables): MutationPromise<CreateGroceryListData, CreateGroceryListVariables>;
export function createGroceryList(dc: DataConnect, vars: CreateGroceryListVariables): MutationPromise<CreateGroceryListData, CreateGroceryListVariables>;

interface GetActiveGroceryListsRef {
  /* Allow users to create refs without passing in DataConnect */
  (vars: GetActiveGroceryListsVariables): QueryRef<GetActiveGroceryListsData, GetActiveGroceryListsVariables>;
  /* Allow users to pass in custom DataConnect instances */
  (dc: DataConnect, vars: GetActiveGroceryListsVariables): QueryRef<GetActiveGroceryListsData, GetActiveGroceryListsVariables>;
  operationName: string;
}
export const getActiveGroceryListsRef: GetActiveGroceryListsRef;

export function getActiveGroceryLists(vars: GetActiveGroceryListsVariables): QueryPromise<GetActiveGroceryListsData, GetActiveGroceryListsVariables>;
export function getActiveGroceryLists(dc: DataConnect, vars: GetActiveGroceryListsVariables): QueryPromise<GetActiveGroceryListsData, GetActiveGroceryListsVariables>;

interface SubmitCommunityPriceRef {
  /* Allow users to create refs without passing in DataConnect */
  (vars: SubmitCommunityPriceVariables): MutationRef<SubmitCommunityPriceData, SubmitCommunityPriceVariables>;
  /* Allow users to pass in custom DataConnect instances */
  (dc: DataConnect, vars: SubmitCommunityPriceVariables): MutationRef<SubmitCommunityPriceData, SubmitCommunityPriceVariables>;
  operationName: string;
}
export const submitCommunityPriceRef: SubmitCommunityPriceRef;

export function submitCommunityPrice(vars: SubmitCommunityPriceVariables): MutationPromise<SubmitCommunityPriceData, SubmitCommunityPriceVariables>;
export function submitCommunityPrice(dc: DataConnect, vars: SubmitCommunityPriceVariables): MutationPromise<SubmitCommunityPriceData, SubmitCommunityPriceVariables>;

interface GetCommunityPricesRef {
  /* Allow users to create refs without passing in DataConnect */
  (vars: GetCommunityPricesVariables): QueryRef<GetCommunityPricesData, GetCommunityPricesVariables>;
  /* Allow users to pass in custom DataConnect instances */
  (dc: DataConnect, vars: GetCommunityPricesVariables): QueryRef<GetCommunityPricesData, GetCommunityPricesVariables>;
  operationName: string;
}
export const getCommunityPricesRef: GetCommunityPricesRef;

export function getCommunityPrices(vars: GetCommunityPricesVariables): QueryPromise<GetCommunityPricesData, GetCommunityPricesVariables>;
export function getCommunityPrices(dc: DataConnect, vars: GetCommunityPricesVariables): QueryPromise<GetCommunityPricesData, GetCommunityPricesVariables>;

