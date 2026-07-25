/**
 * Department rollup for the product taxonomy (receipt reports rebuild).
 *
 * `category_hint` on line items is free text from the parser and cannot be
 * charted. Departments give the Spending report a small, stable grouping:
 * every `product_canonical` in the taxonomy maps to exactly one department.
 * The membership below mirrors the section grouping of PRODUCT_TAXONOMY; a
 * unit test asserts the two files cover the identical product set, so adding
 * a taxonomy entry without assigning a department fails the build.
 */

export interface ReceiptDepartment {
  id: string;
  label: string;
}

/** Display order for the Spending report legend. */
export const RECEIPT_DEPARTMENTS: readonly ReceiptDepartment[] = [
  { id: 'produce', label: 'Produce' },
  { id: 'dairy-eggs', label: 'Dairy & eggs' },
  { id: 'meat-seafood', label: 'Meat & seafood' },
  { id: 'bakery-grains', label: 'Bakery & grains' },
  { id: 'frozen', label: 'Frozen' },
  { id: 'pantry', label: 'Pantry' },
  { id: 'snacks', label: 'Snacks & sweets' },
  { id: 'beverages', label: 'Beverages' },
  { id: 'baby-kids', label: 'Baby & kids' },
  { id: 'pet', label: 'Pet' },
  { id: 'health-care', label: 'Health & personal care' },
  { id: 'household', label: 'Household' },
  { id: 'home-garden', label: 'Home & garden' },
  { id: 'clothing-retail', label: 'Clothing & retail' },
  { id: 'auto-fuel', label: 'Auto & fuel' },
  { id: 'services-fees', label: 'Services & fees' },
  { id: 'restaurant', label: 'Restaurant' },
  { id: 'other', label: 'Everything else' },
] as const;

const MEMBERSHIP: Record<string, string[]> = {
  'dairy-eggs': [
    'milk',
    'cream',
    'half and half',
    'butter',
    'margarine',
    'cheese',
    'cream cheese',
    'cottage cheese',
    'yogurt',
    'sour cream',
    'eggs',
    'plant milk',
  ],
  'bakery-grains': [
    'bread',
    'buns and rolls',
    'bagels',
    'tortillas',
    'cake',
    'cookies',
    'pastry',
    'muffins',
    'pizza dough',
    'flour',
    'sugar',
    'baking mix',
    'baking supplies',
    'cereal',
    'oatmeal',
    'granola',
    'rice',
    'pasta',
    'noodles',
    'crackers',
  ],
  'meat-seafood': [
    'beef',
    'ground beef',
    'pork',
    'bacon',
    'sausage',
    'ham',
    'chicken',
    'turkey',
    'hot dogs',
    'deli meat',
    'fish',
    'shrimp',
    'seafood',
    'plant-based meat',
  ],
  produce: [
    'apples',
    'bananas',
    'berries',
    'grapes',
    'citrus',
    'melon',
    'stone fruit',
    'fruit',
    'lettuce',
    'salad greens',
    'spinach',
    'tomatoes',
    'potatoes',
    'onions',
    'garlic',
    'peppers',
    'carrots',
    'celery',
    'broccoli',
    'cucumbers',
    'mushrooms',
    'corn',
    'squash',
    'avocados',
    'herbs',
    'vegetables',
  ],
  frozen: [
    'frozen vegetables',
    'frozen fruit',
    'frozen meals',
    'frozen pizza',
    'ice cream',
    'frozen dessert',
    'frozen breakfast',
  ],
  pantry: [
    'canned vegetables',
    'canned fruit',
    'canned beans',
    'canned soup',
    'canned fish',
    'canned tomatoes',
    'broth and stock',
    'peanut butter',
    'jam and jelly',
    'honey',
    'syrup',
    'cooking oil',
    'olive oil',
    'vinegar',
    'salad dressing',
    'condiments',
    'ketchup',
    'mustard',
    'mayonnaise',
    'hot sauce',
    'salsa',
    'soy sauce',
    'spices and seasoning',
    'salt',
    'pickles and olives',
    'dried beans and lentils',
    'dried fruit',
    'nuts',
    'seeds',
    'protein powder',
    'meal replacement',
  ],
  snacks: [
    'chips',
    'pretzels',
    'popcorn',
    'snack bars',
    'candy',
    'chocolate',
    'gum and mints',
  ],
  beverages: [
    'water',
    'sparkling water',
    'soda',
    'juice',
    'sports drink',
    'energy drink',
    'coffee',
    'tea',
    'drink mix',
    'beer',
    'wine',
    'spirits',
  ],
  'baby-kids': [
    'baby formula',
    'baby food',
    'diapers',
    'baby wipes',
    'baby care',
  ],
  pet: ['dog food', 'cat food', 'pet treats', 'pet litter', 'pet supplies'],
  'health-care': [
    'vitamins and supplements',
    'pain relief',
    'cold and flu medicine',
    'allergy medicine',
    'digestive medicine',
    'first aid',
    'prescription',
    'soap',
    'body wash',
    'shampoo',
    'conditioner',
    'hair care',
    'deodorant',
    'toothpaste',
    'toothbrush',
    'oral care',
    'shaving',
    'skin care',
    'sunscreen',
    'cosmetics',
    'feminine care',
    'incontinence care',
    'contact lens care',
  ],
  household: [
    'paper towels',
    'toilet paper',
    'facial tissue',
    'napkins',
    'paper plates and cups',
    'food storage bags',
    'aluminum foil and wrap',
    'trash bags',
    'dish soap',
    'dishwasher detergent',
    'laundry detergent',
    'fabric softener',
    'bleach',
    'all-purpose cleaner',
    'bathroom cleaner',
    'glass cleaner',
    'floor cleaner',
    'disinfecting wipes',
    'sponges and scrubbers',
    'air freshener',
    'candles',
    'light bulbs',
    'batteries',
    'glue and tape',
    'office supplies',
    'printer paper',
    'printer ink',
  ],
  'home-garden': [
    'cookware',
    'kitchen utensils',
    'small kitchen appliance',
    'food storage containers',
    'bedding',
    'towels',
    'home decor',
    'furniture',
    'tools',
    'hardware',
    'paint',
    'plants and seeds',
    'garden supplies',
    'grill and outdoor',
  ],
  'clothing-retail': [
    'clothing',
    'shoes',
    'accessories',
    'jewelry',
    'toys',
    'games',
    'books',
    'magazines',
    'greeting cards',
    'gift wrap',
    'electronics',
    'phone accessories',
    'cables and chargers',
    'sporting goods',
    'luggage and bags',
  ],
  'auto-fuel': ['automotive', 'fuel'],
  'services-fees': [
    'bottle deposit',
    'bag fee',
    'service fee',
    'delivery fee',
    'membership fee',
    'gift card',
    'lottery',
    'tobacco',
  ],
  restaurant: [
    'prepared food',
    'restaurant meal',
    'fast food',
    'coffee shop drink',
    'bakery item',
    'alcohol (on-premise)',
  ],
  other: ['other'],
};

const PRODUCT_TO_DEPARTMENT: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const [dept, products] of Object.entries(MEMBERSHIP)) {
    for (const product of products) m.set(product, dept);
  }
  return m;
})();

/** Exposed for the membership-completeness unit test only. */
export function receiptDepartmentMembership(): ReadonlyMap<string, string> {
  return PRODUCT_TO_DEPARTMENT;
}

/**
 * Department for a canonical product. Unknown or null products (including
 * pre-taxonomy rows) land in 'other' so spend is never dropped.
 */
export function departmentOf(productCanonical: string | null): string {
  if (!productCanonical) return 'other';
  return PRODUCT_TO_DEPARTMENT.get(productCanonical) ?? 'other';
}

export function departmentLabel(id: string): string {
  return (
    RECEIPT_DEPARTMENTS.find((d) => d.id === id)?.label ?? 'Everything else'
  );
}
