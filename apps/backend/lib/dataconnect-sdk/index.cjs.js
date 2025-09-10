const { queryRef, executeQuery, mutationRef, executeMutation, validateArgs } = require('firebase/data-connect');

const connectorConfig = {
  connector: 'default',
  service: 'my-eb-app-dataconnect',
  location: 'us-central1'
};
exports.connectorConfig = connectorConfig;

const createReceiptRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return mutationRef(dcInstance, 'CreateReceipt', inputVars);
}
createReceiptRef.operationName = 'CreateReceipt';
exports.createReceiptRef = createReceiptRef;

exports.createReceipt = function createReceipt(dcOrVars, vars) {
  return executeMutation(createReceiptRef(dcOrVars, vars));
};

const getUserReceiptsRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return queryRef(dcInstance, 'GetUserReceipts', inputVars);
}
getUserReceiptsRef.operationName = 'GetUserReceipts';
exports.getUserReceiptsRef = getUserReceiptsRef;

exports.getUserReceipts = function getUserReceipts(dcOrVars, vars) {
  return executeQuery(getUserReceiptsRef(dcOrVars, vars));
};

const createGroceryListRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return mutationRef(dcInstance, 'CreateGroceryList', inputVars);
}
createGroceryListRef.operationName = 'CreateGroceryList';
exports.createGroceryListRef = createGroceryListRef;

exports.createGroceryList = function createGroceryList(dcOrVars, vars) {
  return executeMutation(createGroceryListRef(dcOrVars, vars));
};

const getActiveGroceryListsRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return queryRef(dcInstance, 'GetActiveGroceryLists', inputVars);
}
getActiveGroceryListsRef.operationName = 'GetActiveGroceryLists';
exports.getActiveGroceryListsRef = getActiveGroceryListsRef;

exports.getActiveGroceryLists = function getActiveGroceryLists(dcOrVars, vars) {
  return executeQuery(getActiveGroceryListsRef(dcOrVars, vars));
};

const submitCommunityPriceRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return mutationRef(dcInstance, 'SubmitCommunityPrice', inputVars);
}
submitCommunityPriceRef.operationName = 'SubmitCommunityPrice';
exports.submitCommunityPriceRef = submitCommunityPriceRef;

exports.submitCommunityPrice = function submitCommunityPrice(dcOrVars, vars) {
  return executeMutation(submitCommunityPriceRef(dcOrVars, vars));
};

const getCommunityPricesRef = (dcOrVars, vars) => {
  const { dc: dcInstance, vars: inputVars} = validateArgs(connectorConfig, dcOrVars, vars, true);
  dcInstance._useGeneratedSdk();
  return queryRef(dcInstance, 'GetCommunityPrices', inputVars);
}
getCommunityPricesRef.operationName = 'GetCommunityPrices';
exports.getCommunityPricesRef = getCommunityPricesRef;

exports.getCommunityPrices = function getCommunityPrices(dcOrVars, vars) {
  return executeQuery(getCommunityPricesRef(dcOrVars, vars));
};
