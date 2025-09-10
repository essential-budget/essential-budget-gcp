import { ConnectorConfig } from 'firebase/data-connect';

export const connectorConfig: ConnectorConfig;

export type TimestampString = string;
export type UUIDString = string;
export type Int64String = string;
export type DateString = string;




export interface CommunityPrice_Key {
  id: UUIDString;
  __typename?: 'CommunityPrice_Key';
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

