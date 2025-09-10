# Generated TypeScript README
This README will guide you through the process of using the generated JavaScript SDK package for the connector `default`. It will also provide examples on how to use your generated SDK to call your Data Connect queries and mutations.

***NOTE:** This README is generated alongside the generated SDK. If you make changes to this file, they will be overwritten when the SDK is regenerated.*

# Table of Contents
- [**Overview**](#generated-javascript-readme)
- [**Accessing the connector**](#accessing-the-connector)
  - [*Connecting to the local Emulator*](#connecting-to-the-local-emulator)
- [**Queries**](#queries)
  - [*GetUserReceipts*](#getuserreceipts)
  - [*GetActiveGroceryLists*](#getactivegrocerylists)
  - [*GetCommunityPrices*](#getcommunityprices)
- [**Mutations**](#mutations)
  - [*CreateReceipt*](#createreceipt)
  - [*CreateGroceryList*](#creategrocerylist)
  - [*SubmitCommunityPrice*](#submitcommunityprice)

# Accessing the connector
A connector is a collection of Queries and Mutations. One SDK is generated for each connector - this SDK is generated for the connector `default`. You can find more information about connectors in the [Data Connect documentation](https://firebase.google.com/docs/data-connect#how-does).

You can use this generated SDK by importing from the package `@my-eb-app/dataconnect-sdk` as shown below. Both CommonJS and ESM imports are supported.

You can also follow the instructions from the [Data Connect documentation](https://firebase.google.com/docs/data-connect/web-sdk#set-client).

```typescript
import { getDataConnect } from 'firebase/data-connect';
import { connectorConfig } from '@my-eb-app/dataconnect-sdk';

const dataConnect = getDataConnect(connectorConfig);
```

## Connecting to the local Emulator
By default, the connector will connect to the production service.

To connect to the emulator, you can use the following code.
You can also follow the emulator instructions from the [Data Connect documentation](https://firebase.google.com/docs/data-connect/web-sdk#instrument-clients).

```typescript
import { connectDataConnectEmulator, getDataConnect } from 'firebase/data-connect';
import { connectorConfig } from '@my-eb-app/dataconnect-sdk';

const dataConnect = getDataConnect(connectorConfig);
connectDataConnectEmulator(dataConnect, 'localhost', 9399);
```

After it's initialized, you can call your Data Connect [queries](#queries) and [mutations](#mutations) from your generated SDK.

# Queries

There are two ways to execute a Data Connect Query using the generated Web SDK:
- Using a Query Reference function, which returns a `QueryRef`
  - The `QueryRef` can be used as an argument to `executeQuery()`, which will execute the Query and return a `QueryPromise`
- Using an action shortcut function, which returns a `QueryPromise`
  - Calling the action shortcut function will execute the Query and return a `QueryPromise`

The following is true for both the action shortcut function and the `QueryRef` function:
- The `QueryPromise` returned will resolve to the result of the Query once it has finished executing
- If the Query accepts arguments, both the action shortcut function and the `QueryRef` function accept a single argument: an object that contains all the required variables (and the optional variables) for the Query
- Both functions can be called with or without passing in a `DataConnect` instance as an argument. If no `DataConnect` argument is passed in, then the generated SDK will call `getDataConnect(connectorConfig)` behind the scenes for you.

Below are examples of how to use the `default` connector's generated functions to execute each query. You can also follow the examples from the [Data Connect documentation](https://firebase.google.com/docs/data-connect/web-sdk#using-queries).

## GetUserReceipts
You can execute the `GetUserReceipts` query using the following action shortcut function, or by calling `executeQuery()` after calling the following `QueryRef` function, both of which are defined in [dataconnect-sdk/index.d.ts](./index.d.ts):
```typescript
getUserReceipts(vars: GetUserReceiptsVariables): QueryPromise<GetUserReceiptsData, GetUserReceiptsVariables>;

interface GetUserReceiptsRef {
  ...
  /* Allow users to create refs without passing in DataConnect */
  (vars: GetUserReceiptsVariables): QueryRef<GetUserReceiptsData, GetUserReceiptsVariables>;
}
export const getUserReceiptsRef: GetUserReceiptsRef;
```
You can also pass in a `DataConnect` instance to the action shortcut function or `QueryRef` function.
```typescript
getUserReceipts(dc: DataConnect, vars: GetUserReceiptsVariables): QueryPromise<GetUserReceiptsData, GetUserReceiptsVariables>;

interface GetUserReceiptsRef {
  ...
  (dc: DataConnect, vars: GetUserReceiptsVariables): QueryRef<GetUserReceiptsData, GetUserReceiptsVariables>;
}
export const getUserReceiptsRef: GetUserReceiptsRef;
```

If you need the name of the operation without creating a ref, you can retrieve the operation name by calling the `operationName` property on the getUserReceiptsRef:
```typescript
const name = getUserReceiptsRef.operationName;
console.log(name);
```

### Variables
The `GetUserReceipts` query requires an argument of type `GetUserReceiptsVariables`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:

```typescript
export interface GetUserReceiptsVariables {
  userId: string;
}
```
### Return Type
Recall that executing the `GetUserReceipts` query returns a `QueryPromise` that resolves to an object with a `data` property.

The `data` property is an object of type `GetUserReceiptsData`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:
```typescript
export interface GetUserReceiptsData {
  receipts: ({
    id: UUIDString;
    merchant: string;
    transactionDate: DateString;
    total: number;
    imageUrl: string;
  } & Receipt_Key)[];
}
```
### Using `GetUserReceipts`'s action shortcut function

```typescript
import { getDataConnect } from 'firebase/data-connect';
import { connectorConfig, getUserReceipts, GetUserReceiptsVariables } from '@my-eb-app/dataconnect-sdk';

// The `GetUserReceipts` query requires an argument of type `GetUserReceiptsVariables`:
const getUserReceiptsVars: GetUserReceiptsVariables = {
  userId: ..., 
};

// Call the `getUserReceipts()` function to execute the query.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await getUserReceipts(getUserReceiptsVars);
// Variables can be defined inline as well.
const { data } = await getUserReceipts({ userId: ..., });

// You can also pass in a `DataConnect` instance to the action shortcut function.
const dataConnect = getDataConnect(connectorConfig);
const { data } = await getUserReceipts(dataConnect, getUserReceiptsVars);

console.log(data.receipts);

// Or, you can use the `Promise` API.
getUserReceipts(getUserReceiptsVars).then((response) => {
  const data = response.data;
  console.log(data.receipts);
});
```

### Using `GetUserReceipts`'s `QueryRef` function

```typescript
import { getDataConnect, executeQuery } from 'firebase/data-connect';
import { connectorConfig, getUserReceiptsRef, GetUserReceiptsVariables } from '@my-eb-app/dataconnect-sdk';

// The `GetUserReceipts` query requires an argument of type `GetUserReceiptsVariables`:
const getUserReceiptsVars: GetUserReceiptsVariables = {
  userId: ..., 
};

// Call the `getUserReceiptsRef()` function to get a reference to the query.
const ref = getUserReceiptsRef(getUserReceiptsVars);
// Variables can be defined inline as well.
const ref = getUserReceiptsRef({ userId: ..., });

// You can also pass in a `DataConnect` instance to the `QueryRef` function.
const dataConnect = getDataConnect(connectorConfig);
const ref = getUserReceiptsRef(dataConnect, getUserReceiptsVars);

// Call `executeQuery()` on the reference to execute the query.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await executeQuery(ref);

console.log(data.receipts);

// Or, you can use the `Promise` API.
executeQuery(ref).then((response) => {
  const data = response.data;
  console.log(data.receipts);
});
```

## GetActiveGroceryLists
You can execute the `GetActiveGroceryLists` query using the following action shortcut function, or by calling `executeQuery()` after calling the following `QueryRef` function, both of which are defined in [dataconnect-sdk/index.d.ts](./index.d.ts):
```typescript
getActiveGroceryLists(vars: GetActiveGroceryListsVariables): QueryPromise<GetActiveGroceryListsData, GetActiveGroceryListsVariables>;

interface GetActiveGroceryListsRef {
  ...
  /* Allow users to create refs without passing in DataConnect */
  (vars: GetActiveGroceryListsVariables): QueryRef<GetActiveGroceryListsData, GetActiveGroceryListsVariables>;
}
export const getActiveGroceryListsRef: GetActiveGroceryListsRef;
```
You can also pass in a `DataConnect` instance to the action shortcut function or `QueryRef` function.
```typescript
getActiveGroceryLists(dc: DataConnect, vars: GetActiveGroceryListsVariables): QueryPromise<GetActiveGroceryListsData, GetActiveGroceryListsVariables>;

interface GetActiveGroceryListsRef {
  ...
  (dc: DataConnect, vars: GetActiveGroceryListsVariables): QueryRef<GetActiveGroceryListsData, GetActiveGroceryListsVariables>;
}
export const getActiveGroceryListsRef: GetActiveGroceryListsRef;
```

If you need the name of the operation without creating a ref, you can retrieve the operation name by calling the `operationName` property on the getActiveGroceryListsRef:
```typescript
const name = getActiveGroceryListsRef.operationName;
console.log(name);
```

### Variables
The `GetActiveGroceryLists` query requires an argument of type `GetActiveGroceryListsVariables`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:

```typescript
export interface GetActiveGroceryListsVariables {
  userId: string;
}
```
### Return Type
Recall that executing the `GetActiveGroceryLists` query returns a `QueryPromise` that resolves to an object with a `data` property.

The `data` property is an object of type `GetActiveGroceryListsData`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:
```typescript
export interface GetActiveGroceryListsData {
  groceryLists: ({
    id: UUIDString;
    name: string;
    status: string;
  } & GroceryList_Key)[];
}
```
### Using `GetActiveGroceryLists`'s action shortcut function

```typescript
import { getDataConnect } from 'firebase/data-connect';
import { connectorConfig, getActiveGroceryLists, GetActiveGroceryListsVariables } from '@my-eb-app/dataconnect-sdk';

// The `GetActiveGroceryLists` query requires an argument of type `GetActiveGroceryListsVariables`:
const getActiveGroceryListsVars: GetActiveGroceryListsVariables = {
  userId: ..., 
};

// Call the `getActiveGroceryLists()` function to execute the query.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await getActiveGroceryLists(getActiveGroceryListsVars);
// Variables can be defined inline as well.
const { data } = await getActiveGroceryLists({ userId: ..., });

// You can also pass in a `DataConnect` instance to the action shortcut function.
const dataConnect = getDataConnect(connectorConfig);
const { data } = await getActiveGroceryLists(dataConnect, getActiveGroceryListsVars);

console.log(data.groceryLists);

// Or, you can use the `Promise` API.
getActiveGroceryLists(getActiveGroceryListsVars).then((response) => {
  const data = response.data;
  console.log(data.groceryLists);
});
```

### Using `GetActiveGroceryLists`'s `QueryRef` function

```typescript
import { getDataConnect, executeQuery } from 'firebase/data-connect';
import { connectorConfig, getActiveGroceryListsRef, GetActiveGroceryListsVariables } from '@my-eb-app/dataconnect-sdk';

// The `GetActiveGroceryLists` query requires an argument of type `GetActiveGroceryListsVariables`:
const getActiveGroceryListsVars: GetActiveGroceryListsVariables = {
  userId: ..., 
};

// Call the `getActiveGroceryListsRef()` function to get a reference to the query.
const ref = getActiveGroceryListsRef(getActiveGroceryListsVars);
// Variables can be defined inline as well.
const ref = getActiveGroceryListsRef({ userId: ..., });

// You can also pass in a `DataConnect` instance to the `QueryRef` function.
const dataConnect = getDataConnect(connectorConfig);
const ref = getActiveGroceryListsRef(dataConnect, getActiveGroceryListsVars);

// Call `executeQuery()` on the reference to execute the query.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await executeQuery(ref);

console.log(data.groceryLists);

// Or, you can use the `Promise` API.
executeQuery(ref).then((response) => {
  const data = response.data;
  console.log(data.groceryLists);
});
```

## GetCommunityPrices
You can execute the `GetCommunityPrices` query using the following action shortcut function, or by calling `executeQuery()` after calling the following `QueryRef` function, both of which are defined in [dataconnect-sdk/index.d.ts](./index.d.ts):
```typescript
getCommunityPrices(vars: GetCommunityPricesVariables): QueryPromise<GetCommunityPricesData, GetCommunityPricesVariables>;

interface GetCommunityPricesRef {
  ...
  /* Allow users to create refs without passing in DataConnect */
  (vars: GetCommunityPricesVariables): QueryRef<GetCommunityPricesData, GetCommunityPricesVariables>;
}
export const getCommunityPricesRef: GetCommunityPricesRef;
```
You can also pass in a `DataConnect` instance to the action shortcut function or `QueryRef` function.
```typescript
getCommunityPrices(dc: DataConnect, vars: GetCommunityPricesVariables): QueryPromise<GetCommunityPricesData, GetCommunityPricesVariables>;

interface GetCommunityPricesRef {
  ...
  (dc: DataConnect, vars: GetCommunityPricesVariables): QueryRef<GetCommunityPricesData, GetCommunityPricesVariables>;
}
export const getCommunityPricesRef: GetCommunityPricesRef;
```

If you need the name of the operation without creating a ref, you can retrieve the operation name by calling the `operationName` property on the getCommunityPricesRef:
```typescript
const name = getCommunityPricesRef.operationName;
console.log(name);
```

### Variables
The `GetCommunityPrices` query requires an argument of type `GetCommunityPricesVariables`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:

```typescript
export interface GetCommunityPricesVariables {
  product: string;
  state: string;
}
```
### Return Type
Recall that executing the `GetCommunityPrices` query returns a `QueryPromise` that resolves to an object with a `data` property.

The `data` property is an object of type `GetCommunityPricesData`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:
```typescript
export interface GetCommunityPricesData {
  communityPrices: ({
    productNormalized: string;
    price: number;
    merchant: string;
    state: string;
    scannedDate: DateString;
  })[];
}
```
### Using `GetCommunityPrices`'s action shortcut function

```typescript
import { getDataConnect } from 'firebase/data-connect';
import { connectorConfig, getCommunityPrices, GetCommunityPricesVariables } from '@my-eb-app/dataconnect-sdk';

// The `GetCommunityPrices` query requires an argument of type `GetCommunityPricesVariables`:
const getCommunityPricesVars: GetCommunityPricesVariables = {
  product: ..., 
  state: ..., 
};

// Call the `getCommunityPrices()` function to execute the query.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await getCommunityPrices(getCommunityPricesVars);
// Variables can be defined inline as well.
const { data } = await getCommunityPrices({ product: ..., state: ..., });

// You can also pass in a `DataConnect` instance to the action shortcut function.
const dataConnect = getDataConnect(connectorConfig);
const { data } = await getCommunityPrices(dataConnect, getCommunityPricesVars);

console.log(data.communityPrices);

// Or, you can use the `Promise` API.
getCommunityPrices(getCommunityPricesVars).then((response) => {
  const data = response.data;
  console.log(data.communityPrices);
});
```

### Using `GetCommunityPrices`'s `QueryRef` function

```typescript
import { getDataConnect, executeQuery } from 'firebase/data-connect';
import { connectorConfig, getCommunityPricesRef, GetCommunityPricesVariables } from '@my-eb-app/dataconnect-sdk';

// The `GetCommunityPrices` query requires an argument of type `GetCommunityPricesVariables`:
const getCommunityPricesVars: GetCommunityPricesVariables = {
  product: ..., 
  state: ..., 
};

// Call the `getCommunityPricesRef()` function to get a reference to the query.
const ref = getCommunityPricesRef(getCommunityPricesVars);
// Variables can be defined inline as well.
const ref = getCommunityPricesRef({ product: ..., state: ..., });

// You can also pass in a `DataConnect` instance to the `QueryRef` function.
const dataConnect = getDataConnect(connectorConfig);
const ref = getCommunityPricesRef(dataConnect, getCommunityPricesVars);

// Call `executeQuery()` on the reference to execute the query.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await executeQuery(ref);

console.log(data.communityPrices);

// Or, you can use the `Promise` API.
executeQuery(ref).then((response) => {
  const data = response.data;
  console.log(data.communityPrices);
});
```

# Mutations

There are two ways to execute a Data Connect Mutation using the generated Web SDK:
- Using a Mutation Reference function, which returns a `MutationRef`
  - The `MutationRef` can be used as an argument to `executeMutation()`, which will execute the Mutation and return a `MutationPromise`
- Using an action shortcut function, which returns a `MutationPromise`
  - Calling the action shortcut function will execute the Mutation and return a `MutationPromise`

The following is true for both the action shortcut function and the `MutationRef` function:
- The `MutationPromise` returned will resolve to the result of the Mutation once it has finished executing
- If the Mutation accepts arguments, both the action shortcut function and the `MutationRef` function accept a single argument: an object that contains all the required variables (and the optional variables) for the Mutation
- Both functions can be called with or without passing in a `DataConnect` instance as an argument. If no `DataConnect` argument is passed in, then the generated SDK will call `getDataConnect(connectorConfig)` behind the scenes for you.

Below are examples of how to use the `default` connector's generated functions to execute each mutation. You can also follow the examples from the [Data Connect documentation](https://firebase.google.com/docs/data-connect/web-sdk#using-mutations).

## CreateReceipt
You can execute the `CreateReceipt` mutation using the following action shortcut function, or by calling `executeMutation()` after calling the following `MutationRef` function, both of which are defined in [dataconnect-sdk/index.d.ts](./index.d.ts):
```typescript
createReceipt(vars: CreateReceiptVariables): MutationPromise<CreateReceiptData, CreateReceiptVariables>;

interface CreateReceiptRef {
  ...
  /* Allow users to create refs without passing in DataConnect */
  (vars: CreateReceiptVariables): MutationRef<CreateReceiptData, CreateReceiptVariables>;
}
export const createReceiptRef: CreateReceiptRef;
```
You can also pass in a `DataConnect` instance to the action shortcut function or `MutationRef` function.
```typescript
createReceipt(dc: DataConnect, vars: CreateReceiptVariables): MutationPromise<CreateReceiptData, CreateReceiptVariables>;

interface CreateReceiptRef {
  ...
  (dc: DataConnect, vars: CreateReceiptVariables): MutationRef<CreateReceiptData, CreateReceiptVariables>;
}
export const createReceiptRef: CreateReceiptRef;
```

If you need the name of the operation without creating a ref, you can retrieve the operation name by calling the `operationName` property on the createReceiptRef:
```typescript
const name = createReceiptRef.operationName;
console.log(name);
```

### Variables
The `CreateReceipt` mutation requires an argument of type `CreateReceiptVariables`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:

```typescript
export interface CreateReceiptVariables {
  userId: string;
  merchant: string;
  transactionDate: DateString;
  total: number;
  imageUrl: string;
  ocrText?: string | null;
}
```
### Return Type
Recall that executing the `CreateReceipt` mutation returns a `MutationPromise` that resolves to an object with a `data` property.

The `data` property is an object of type `CreateReceiptData`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:
```typescript
export interface CreateReceiptData {
  receipt_insert: Receipt_Key;
}
```
### Using `CreateReceipt`'s action shortcut function

```typescript
import { getDataConnect } from 'firebase/data-connect';
import { connectorConfig, createReceipt, CreateReceiptVariables } from '@my-eb-app/dataconnect-sdk';

// The `CreateReceipt` mutation requires an argument of type `CreateReceiptVariables`:
const createReceiptVars: CreateReceiptVariables = {
  userId: ..., 
  merchant: ..., 
  transactionDate: ..., 
  total: ..., 
  imageUrl: ..., 
  ocrText: ..., // optional
};

// Call the `createReceipt()` function to execute the mutation.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await createReceipt(createReceiptVars);
// Variables can be defined inline as well.
const { data } = await createReceipt({ userId: ..., merchant: ..., transactionDate: ..., total: ..., imageUrl: ..., ocrText: ..., });

// You can also pass in a `DataConnect` instance to the action shortcut function.
const dataConnect = getDataConnect(connectorConfig);
const { data } = await createReceipt(dataConnect, createReceiptVars);

console.log(data.receipt_insert);

// Or, you can use the `Promise` API.
createReceipt(createReceiptVars).then((response) => {
  const data = response.data;
  console.log(data.receipt_insert);
});
```

### Using `CreateReceipt`'s `MutationRef` function

```typescript
import { getDataConnect, executeMutation } from 'firebase/data-connect';
import { connectorConfig, createReceiptRef, CreateReceiptVariables } from '@my-eb-app/dataconnect-sdk';

// The `CreateReceipt` mutation requires an argument of type `CreateReceiptVariables`:
const createReceiptVars: CreateReceiptVariables = {
  userId: ..., 
  merchant: ..., 
  transactionDate: ..., 
  total: ..., 
  imageUrl: ..., 
  ocrText: ..., // optional
};

// Call the `createReceiptRef()` function to get a reference to the mutation.
const ref = createReceiptRef(createReceiptVars);
// Variables can be defined inline as well.
const ref = createReceiptRef({ userId: ..., merchant: ..., transactionDate: ..., total: ..., imageUrl: ..., ocrText: ..., });

// You can also pass in a `DataConnect` instance to the `MutationRef` function.
const dataConnect = getDataConnect(connectorConfig);
const ref = createReceiptRef(dataConnect, createReceiptVars);

// Call `executeMutation()` on the reference to execute the mutation.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await executeMutation(ref);

console.log(data.receipt_insert);

// Or, you can use the `Promise` API.
executeMutation(ref).then((response) => {
  const data = response.data;
  console.log(data.receipt_insert);
});
```

## CreateGroceryList
You can execute the `CreateGroceryList` mutation using the following action shortcut function, or by calling `executeMutation()` after calling the following `MutationRef` function, both of which are defined in [dataconnect-sdk/index.d.ts](./index.d.ts):
```typescript
createGroceryList(vars: CreateGroceryListVariables): MutationPromise<CreateGroceryListData, CreateGroceryListVariables>;

interface CreateGroceryListRef {
  ...
  /* Allow users to create refs without passing in DataConnect */
  (vars: CreateGroceryListVariables): MutationRef<CreateGroceryListData, CreateGroceryListVariables>;
}
export const createGroceryListRef: CreateGroceryListRef;
```
You can also pass in a `DataConnect` instance to the action shortcut function or `MutationRef` function.
```typescript
createGroceryList(dc: DataConnect, vars: CreateGroceryListVariables): MutationPromise<CreateGroceryListData, CreateGroceryListVariables>;

interface CreateGroceryListRef {
  ...
  (dc: DataConnect, vars: CreateGroceryListVariables): MutationRef<CreateGroceryListData, CreateGroceryListVariables>;
}
export const createGroceryListRef: CreateGroceryListRef;
```

If you need the name of the operation without creating a ref, you can retrieve the operation name by calling the `operationName` property on the createGroceryListRef:
```typescript
const name = createGroceryListRef.operationName;
console.log(name);
```

### Variables
The `CreateGroceryList` mutation requires an argument of type `CreateGroceryListVariables`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:

```typescript
export interface CreateGroceryListVariables {
  userId: string;
  name: string;
}
```
### Return Type
Recall that executing the `CreateGroceryList` mutation returns a `MutationPromise` that resolves to an object with a `data` property.

The `data` property is an object of type `CreateGroceryListData`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:
```typescript
export interface CreateGroceryListData {
  groceryList_insert: GroceryList_Key;
}
```
### Using `CreateGroceryList`'s action shortcut function

```typescript
import { getDataConnect } from 'firebase/data-connect';
import { connectorConfig, createGroceryList, CreateGroceryListVariables } from '@my-eb-app/dataconnect-sdk';

// The `CreateGroceryList` mutation requires an argument of type `CreateGroceryListVariables`:
const createGroceryListVars: CreateGroceryListVariables = {
  userId: ..., 
  name: ..., 
};

// Call the `createGroceryList()` function to execute the mutation.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await createGroceryList(createGroceryListVars);
// Variables can be defined inline as well.
const { data } = await createGroceryList({ userId: ..., name: ..., });

// You can also pass in a `DataConnect` instance to the action shortcut function.
const dataConnect = getDataConnect(connectorConfig);
const { data } = await createGroceryList(dataConnect, createGroceryListVars);

console.log(data.groceryList_insert);

// Or, you can use the `Promise` API.
createGroceryList(createGroceryListVars).then((response) => {
  const data = response.data;
  console.log(data.groceryList_insert);
});
```

### Using `CreateGroceryList`'s `MutationRef` function

```typescript
import { getDataConnect, executeMutation } from 'firebase/data-connect';
import { connectorConfig, createGroceryListRef, CreateGroceryListVariables } from '@my-eb-app/dataconnect-sdk';

// The `CreateGroceryList` mutation requires an argument of type `CreateGroceryListVariables`:
const createGroceryListVars: CreateGroceryListVariables = {
  userId: ..., 
  name: ..., 
};

// Call the `createGroceryListRef()` function to get a reference to the mutation.
const ref = createGroceryListRef(createGroceryListVars);
// Variables can be defined inline as well.
const ref = createGroceryListRef({ userId: ..., name: ..., });

// You can also pass in a `DataConnect` instance to the `MutationRef` function.
const dataConnect = getDataConnect(connectorConfig);
const ref = createGroceryListRef(dataConnect, createGroceryListVars);

// Call `executeMutation()` on the reference to execute the mutation.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await executeMutation(ref);

console.log(data.groceryList_insert);

// Or, you can use the `Promise` API.
executeMutation(ref).then((response) => {
  const data = response.data;
  console.log(data.groceryList_insert);
});
```

## SubmitCommunityPrice
You can execute the `SubmitCommunityPrice` mutation using the following action shortcut function, or by calling `executeMutation()` after calling the following `MutationRef` function, both of which are defined in [dataconnect-sdk/index.d.ts](./index.d.ts):
```typescript
submitCommunityPrice(vars: SubmitCommunityPriceVariables): MutationPromise<SubmitCommunityPriceData, SubmitCommunityPriceVariables>;

interface SubmitCommunityPriceRef {
  ...
  /* Allow users to create refs without passing in DataConnect */
  (vars: SubmitCommunityPriceVariables): MutationRef<SubmitCommunityPriceData, SubmitCommunityPriceVariables>;
}
export const submitCommunityPriceRef: SubmitCommunityPriceRef;
```
You can also pass in a `DataConnect` instance to the action shortcut function or `MutationRef` function.
```typescript
submitCommunityPrice(dc: DataConnect, vars: SubmitCommunityPriceVariables): MutationPromise<SubmitCommunityPriceData, SubmitCommunityPriceVariables>;

interface SubmitCommunityPriceRef {
  ...
  (dc: DataConnect, vars: SubmitCommunityPriceVariables): MutationRef<SubmitCommunityPriceData, SubmitCommunityPriceVariables>;
}
export const submitCommunityPriceRef: SubmitCommunityPriceRef;
```

If you need the name of the operation without creating a ref, you can retrieve the operation name by calling the `operationName` property on the submitCommunityPriceRef:
```typescript
const name = submitCommunityPriceRef.operationName;
console.log(name);
```

### Variables
The `SubmitCommunityPrice` mutation requires an argument of type `SubmitCommunityPriceVariables`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:

```typescript
export interface SubmitCommunityPriceVariables {
  productNormalized: string;
  price: number;
  merchant: string;
  state: string;
  scannedDate: DateString;
}
```
### Return Type
Recall that executing the `SubmitCommunityPrice` mutation returns a `MutationPromise` that resolves to an object with a `data` property.

The `data` property is an object of type `SubmitCommunityPriceData`, which is defined in [dataconnect-sdk/index.d.ts](./index.d.ts). It has the following fields:
```typescript
export interface SubmitCommunityPriceData {
  communityPrice_insert: CommunityPrice_Key;
}
```
### Using `SubmitCommunityPrice`'s action shortcut function

```typescript
import { getDataConnect } from 'firebase/data-connect';
import { connectorConfig, submitCommunityPrice, SubmitCommunityPriceVariables } from '@my-eb-app/dataconnect-sdk';

// The `SubmitCommunityPrice` mutation requires an argument of type `SubmitCommunityPriceVariables`:
const submitCommunityPriceVars: SubmitCommunityPriceVariables = {
  productNormalized: ..., 
  price: ..., 
  merchant: ..., 
  state: ..., 
  scannedDate: ..., 
};

// Call the `submitCommunityPrice()` function to execute the mutation.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await submitCommunityPrice(submitCommunityPriceVars);
// Variables can be defined inline as well.
const { data } = await submitCommunityPrice({ productNormalized: ..., price: ..., merchant: ..., state: ..., scannedDate: ..., });

// You can also pass in a `DataConnect` instance to the action shortcut function.
const dataConnect = getDataConnect(connectorConfig);
const { data } = await submitCommunityPrice(dataConnect, submitCommunityPriceVars);

console.log(data.communityPrice_insert);

// Or, you can use the `Promise` API.
submitCommunityPrice(submitCommunityPriceVars).then((response) => {
  const data = response.data;
  console.log(data.communityPrice_insert);
});
```

### Using `SubmitCommunityPrice`'s `MutationRef` function

```typescript
import { getDataConnect, executeMutation } from 'firebase/data-connect';
import { connectorConfig, submitCommunityPriceRef, SubmitCommunityPriceVariables } from '@my-eb-app/dataconnect-sdk';

// The `SubmitCommunityPrice` mutation requires an argument of type `SubmitCommunityPriceVariables`:
const submitCommunityPriceVars: SubmitCommunityPriceVariables = {
  productNormalized: ..., 
  price: ..., 
  merchant: ..., 
  state: ..., 
  scannedDate: ..., 
};

// Call the `submitCommunityPriceRef()` function to get a reference to the mutation.
const ref = submitCommunityPriceRef(submitCommunityPriceVars);
// Variables can be defined inline as well.
const ref = submitCommunityPriceRef({ productNormalized: ..., price: ..., merchant: ..., state: ..., scannedDate: ..., });

// You can also pass in a `DataConnect` instance to the `MutationRef` function.
const dataConnect = getDataConnect(connectorConfig);
const ref = submitCommunityPriceRef(dataConnect, submitCommunityPriceVars);

// Call `executeMutation()` on the reference to execute the mutation.
// You can use the `await` keyword to wait for the promise to resolve.
const { data } = await executeMutation(ref);

console.log(data.communityPrice_insert);

// Or, you can use the `Promise` API.
executeMutation(ref).then((response) => {
  const data = response.data;
  console.log(data.communityPrice_insert);
});
```

