import { queryRef, executeQuery, mutationRef, executeMutation, validateArgs } from 'firebase/data-connect';

export const connectorConfig = {
  connector: 'default',
  service: 'my-eb-app-dataconnect',
  location: 'us-central1'
};

export const createReceiptRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return mutationRef(dcInstance, 'CreateReceipt', inputVars);
}
createReceiptRef.operationName = 'CreateReceipt';

export function createReceipt(dcOrVars, vars) {
  return executeMutation(createReceiptRef(dcOrVars, vars));
}

export const getUserReceiptsRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return queryRef(dcInstance, 'GetUserReceipts', inputVars);
}
getUserReceiptsRef.operationName = 'GetUserReceipts';

export function getUserReceipts(dcOrVars, vars) {
  return executeQuery(getUserReceiptsRef(dcOrVars, vars));
}

export const createGroceryListRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return mutationRef(dcInstance, 'CreateGroceryList', inputVars);
}
createGroceryListRef.operationName = 'CreateGroceryList';

export function createGroceryList(dcOrVars, vars) {
  return executeMutation(createGroceryListRef(dcOrVars, vars));
}

export const getActiveGroceryListsRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return queryRef(dcInstance, 'GetActiveGroceryLists', inputVars);
}
getActiveGroceryListsRef.operationName = 'GetActiveGroceryLists';

export function getActiveGroceryLists(dcOrVars, vars) {
  return executeQuery(getActiveGroceryListsRef(dcOrVars, vars));
}

export const submitCommunityPriceRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return mutationRef(dcInstance, 'SubmitCommunityPrice', inputVars);
}
submitCommunityPriceRef.operationName = 'SubmitCommunityPrice';

export function submitCommunityPrice(dcOrVars, vars) {
  return executeMutation(submitCommunityPriceRef(dcOrVars, vars));
}

export const getCommunityPricesRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return queryRef(dcInstance, 'GetCommunityPrices', inputVars);
}
getCommunityPricesRef.operationName = 'GetCommunityPrices';

export function getCommunityPrices(dcOrVars, vars) {
  return executeQuery(getCommunityPricesRef(dcOrVars, vars));
}

