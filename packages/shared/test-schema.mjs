import { CreateCategorySchema } from './dist/schemas/budget-tracker/category.schema.js';

const testData = { nm: 'Groceries', tp: 'E' };

try {
  const result = CreateCategorySchema.parse(testData);
  console.log('SUCCESS:', JSON.stringify(result));
} catch (error) {
  console.log('ERROR:', error.errors || error);
}
