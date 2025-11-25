export interface BudgetIcon {
  name: string;
  icon: string;
  prevIcon?: string | null;
  category?: string;
  synonyms?: string[];
  systemOnly?: boolean;
}

export const ICON_CATEGORIES = {
  BANKING_AND_FINANCE: 'Banking & Finance',
  BUSINESS_AND_WORK: 'Business & Work',
  HOUSING: 'Housing',
  TRANSPORTATION: 'Transportation',
  UTILITIES: 'Utilities',
  FOOD: 'Food',
  HEALTHCARE: 'Healthcare',
  PERSONAL: 'Personal',
  EDUCATION: 'Education',
  ENTERTAINMENT: 'Entertainment',
  TRAVEL: 'Travel',
  FAMILY_AND_PETS: 'Family & Pets',
  SPECIAL: 'Special',
  SUBSCRIPTIONS: 'Subscriptions',
  TRACKING: 'Tracking',
} as const;

/** List of all icon category names for use in icon picker and AI suggestions */
export const ICON_CATEGORY_NAMES = Object.values(ICON_CATEGORIES);

// Keep internal reference for BudgetIcons array
const CATEGORIES = ICON_CATEGORIES;

/**
 * Comprehensive budgeting item set with legacy mappings, search synonyms, and categories
 */
export const BudgetIcons: BudgetIcon[] = [
  // Banking & Finance
  {
    name: 'Bank',
    icon: 'Landmark',
    prevIcon: 'saving-bank',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: [
      'bank',
      'financial institution',
      'savings',
      CATEGORIES.BANKING_AND_FINANCE,
      'finance',
    ],
  },
  {
    name: 'Savings',
    icon: 'PiggyBank',
    prevIcon: 'saving-piggy-bank',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['savings', 'piggy bank', 'emergency fund', 'reserve', 'save'],
  },
  {
    name: 'Credit Card',
    icon: 'CreditCard',
    prevIcon: 'credit-card',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['credit', 'debit', 'card', 'payment', 'plastic'],
  },
  {
    name: 'Cash',
    icon: 'Wallet',
    prevIcon: 'cash-payment-bag-2',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['wallet', 'cash', 'money', 'payment', 'physical money'],
  },
  {
    name: 'Bills',
    icon: 'Receipt',
    prevIcon: 'cash-payment-bill-3',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['bills', 'receipts', 'payments', 'invoices', 'statements'],
  },
  {
    name: 'Currency',
    icon: 'DollarSign',
    prevIcon: 'cash-payment-person',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['money', 'currency', 'dollars', 'cash', 'funds'],
  },
  {
    name: 'Stock Market',
    icon: 'TrendingUp',
    prevIcon: 'saving-bull-increase',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['stocks', 'market', 'investments', 'trading', 'finance'],
  },
  {
    name: 'Gold',
    icon: 'Diamond',
    prevIcon: 'gold-bars',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['gold', 'precious metals', 'assets', 'investment', 'valuable'],
  },
  {
    name: 'Safe',
    icon: 'Vault',
    prevIcon: 'saving-bank-cash',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['vault', 'safe', 'security', 'storage', 'protection'],
  },
  {
    name: 'Check',
    icon: 'FileCheck',
    prevIcon: 'check-payment-sign',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['check', 'payment', 'bank check', 'money order', 'payment'],
  },

  // Business & Work
  {
    name: 'Business',
    icon: 'Briefcase',
    prevIcon: 'business-deal-handshake',
    category: CATEGORIES.BUSINESS_AND_WORK,
    synonyms: ['business', 'work', 'job', 'career', 'professional'],
  },
  {
    name: 'Handshake',
    icon: 'Handshake',
    prevIcon: 'business-deal-handshake',
    category: CATEGORIES.BUSINESS_AND_WORK,
    synonyms: ['deal', 'agreement', 'contract', 'partnership', 'business'],
  },
  {
    name: 'Documents',
    icon: 'FileText',
    prevIcon: 'accounting-document',
    category: CATEGORIES.BUSINESS_AND_WORK,
    synonyms: ['documents', 'papers', 'files', 'records', 'paperwork'],
  },
  {
    name: 'Meeting',
    icon: 'Users',
    prevIcon: null,
    category: CATEGORIES.BUSINESS_AND_WORK,
    synonyms: ['meeting', 'conference', 'team', 'collaboration', 'group'],
  },

  // Housing & Property
  {
    name: 'Home',
    icon: 'House',
    prevIcon: 'house',
    category: CATEGORIES.HOUSING,
    synonyms: ['home', 'house', 'residence', 'property', 'living'],
  },
  {
    name: 'Rent',
    icon: 'Key',
    prevIcon: 'real-estate-sign-rent',
    category: CATEGORIES.HOUSING,
    synonyms: ['rent', 'lease', 'rental', 'tenant', 'housing'],
  },
  {
    name: 'Mortgage',
    icon: 'Building',
    prevIcon: 'real-estate-action-house-dollar',
    category: CATEGORIES.HOUSING,
    synonyms: [
      'mortgage',
      'loan',
      'property',
      'real estate',
      'housing payment',
    ],
  },
  {
    name: 'Furniture',
    icon: 'Armchair',
    prevIcon: 'armchair',
    category: CATEGORIES.HOUSING,
    synonyms: ['furniture', 'decor', 'furnishings', 'home goods', 'interior'],
  },
  {
    name: 'Garden',
    icon: 'Flower2',
    prevIcon: 'gardening-tools',
    category: CATEGORIES.HOUSING,
    synonyms: ['garden', 'yard', 'landscaping', 'plants', 'outdoor'],
  },
  {
    name: 'Tools',
    icon: 'Wrench',
    prevIcon: 'tools-screwdriver-1',
    category: CATEGORIES.HOUSING,
    synonyms: ['tools', 'equipment', 'hardware', 'repairs', 'maintenance'],
  },
  {
    name: 'Security',
    icon: 'Lock',
    prevIcon: 'lock-unlock',
    category: CATEGORIES.HOUSING,
    synonyms: ['security', 'locks', 'safety', 'protection', 'home security'],
  },

  // Transportation
  {
    name: 'Car',
    icon: 'Car',
    prevIcon: 'sports-car-2',
    category: CATEGORIES.TRANSPORTATION,
    synonyms: ['car', 'auto', 'vehicle', 'automobile', 'transportation'],
  },
  {
    name: 'Bus',
    icon: 'Bus',
    prevIcon: 'bus-2',
    category: CATEGORIES.TRANSPORTATION,
    synonyms: [
      'bus',
      'public transport',
      'transit',
      'commute',
      'transportation',
    ],
  },
  {
    name: 'Train',
    icon: 'TrainFront',
    prevIcon: 'railroad-train-1',
    category: CATEGORIES.TRANSPORTATION,
    synonyms: ['train', 'rail', 'transit', 'commute', 'transportation'],
  },
  {
    name: 'Fuel',
    icon: 'Fuel',
    prevIcon: 'gas-f',
    category: CATEGORIES.TRANSPORTATION,
    synonyms: ['gas', 'fuel', 'petrol', 'diesel', 'energy'],
  },
  {
    name: 'Parking',
    icon: 'CircleParking',
    prevIcon: 'parking-p-1',
    category: CATEGORIES.TRANSPORTATION,
    synonyms: ['parking', 'garage', 'lot', 'space', 'storage'],
  },
  {
    name: 'Taxi',
    icon: 'CarTaxiFront',
    prevIcon: 'taxi',
    category: CATEGORIES.TRANSPORTATION,
    synonyms: ['taxi', 'cab', 'ride share', 'uber', 'transportation'],
  },
  {
    name: 'Bicycle',
    icon: 'Bike',
    prevIcon: 'fitness-bicycle-1',
    category: CATEGORIES.TRANSPORTATION,
    synonyms: ['bike', 'bicycle', 'cycling', 'transportation', 'exercise'],
  },

  // Utilities & Services
  {
    name: 'Electricity',
    icon: 'Zap',
    prevIcon: 'light-bulb-1',
    category: CATEGORIES.UTILITIES,
    synonyms: ['electricity', 'power', 'energy', 'utility', 'electric'],
  },
  {
    name: 'Water',
    icon: 'Droplet',
    prevIcon: 'water-fountain-drop',
    category: CATEGORIES.UTILITIES,
    synonyms: ['water', 'utility', 'plumbing', 'hydro', 'utilities'],
  },
  {
    name: 'Internet',
    icon: 'Wifi',
    prevIcon: 'wifi-monitor-1',
    category: CATEGORIES.UTILITIES,
    synonyms: ['internet', 'wifi', 'broadband', 'connection', 'network'],
  },
  {
    name: 'Phone',
    icon: 'Phone',
    prevIcon: 'phone-retro-1',
    category: CATEGORIES.UTILITIES,
    synonyms: ['phone', 'telephone', 'mobile', 'communication', 'utility'],
  },
  {
    name: 'Trash',
    icon: 'Trash2',
    prevIcon: 'bin-2-alternate',
    category: CATEGORIES.UTILITIES,
    synonyms: ['garbage', 'trash', 'waste', 'disposal', 'utility'],
  },
  {
    name: 'Cleaning',
    icon: 'SprayCan',
    prevIcon: 'cleaning-woman-1',
    category: CATEGORIES.UTILITIES,
    synonyms: ['cleaning', 'housekeeping', 'maintenance', 'service', 'maid'],
  },

  // Food & Dining
  {
    name: 'Groceries',
    icon: 'ShoppingCart',
    prevIcon: 'shopping-cart-empty-1',
    category: CATEGORIES.FOOD,
    synonyms: ['groceries', 'food', 'supermarket', 'shopping', 'provisions'],
  },
  {
    name: 'Restaurant',
    icon: 'UtensilsCrossed',
    prevIcon: 'style-three-pin-restaurant',
    category: CATEGORIES.FOOD,
    synonyms: ['restaurant', 'dining', 'eating out', 'food', 'meal'],
  },
  {
    name: 'Coffee',
    icon: 'Coffee',
    prevIcon: null,
    category: CATEGORIES.FOOD,
    synonyms: ['coffee', 'cafe', 'drinks', 'beverages', 'snacks'],
  },
  {
    name: 'FastFood',
    icon: 'Pizza',
    prevIcon: 'fast-food-double-burger',
    category: CATEGORIES.FOOD,
    synonyms: ['fast food', 'takeout', 'quick meal', 'burger', 'pizza'],
  },
  {
    name: 'Bar',
    icon: 'Beer',
    prevIcon: 'beer-mug',
    category: CATEGORIES.FOOD,
    synonyms: ['bar', 'drinks', 'alcohol', 'nightlife', 'entertainment'],
  },

  // Healthcare
  {
    name: 'Medical',
    icon: 'Stethoscope',
    prevIcon: 'medical-personnel-doctor',
    category: CATEGORIES.HEALTHCARE,
    synonyms: ['medical', 'doctor', 'healthcare', 'physician', 'medicine'],
  },
  {
    name: 'Hospital',
    icon: 'Building2',
    prevIcon: 'medical-hospital-1',
    category: CATEGORIES.HEALTHCARE,
    synonyms: ['hospital', 'medical center', 'emergency', 'care', 'facility'],
  },
  {
    name: 'Dental',
    icon: 'Smile',
    prevIcon: 'dentistry-tooth',
    category: CATEGORIES.HEALTHCARE,
    synonyms: ['dental', 'dentist', 'teeth', 'oral care', 'healthcare'],
  },
  {
    name: 'Vision',
    icon: 'Eye',
    prevIcon: 'view-1',
    category: CATEGORIES.HEALTHCARE,
    synonyms: ['vision', 'eye care', 'optometrist', 'glasses', 'healthcare'],
  },
  {
    name: 'Pharmacy',
    icon: 'Pill',
    prevIcon: 'pill-clock',
    category: CATEGORIES.HEALTHCARE,
    synonyms: ['pharmacy', 'medicine', 'prescription', 'drugs', 'healthcare'],
  },
  {
    name: 'Insurance',
    icon: 'Shield',
    prevIcon: 'insurance-hand',
    category: CATEGORIES.HEALTHCARE,
    synonyms: [
      'insurance',
      'coverage',
      'protection',
      'health insurance',
      'medical',
    ],
  },

  // Personal Care
  {
    name: 'Haircut',
    icon: 'Scissors',
    prevIcon: 'hair-dress-cut',
    category: CATEGORIES.PERSONAL,
    synonyms: ['haircut', 'salon', 'grooming', 'hair care', 'style'],
  },
  {
    name: 'Spa',
    icon: 'Sparkles',
    prevIcon: 'spa-lotus-1',
    category: CATEGORIES.PERSONAL,
    synonyms: ['spa', 'massage', 'relaxation', 'wellness', 'self-care'],
  },
  {
    name: 'Gym',
    icon: 'Dumbbell',
    prevIcon: 'fitness-weightlift',
    category: CATEGORIES.PERSONAL,
    synonyms: ['gym', 'fitness', 'exercise', 'workout', 'health'],
  },
  {
    name: 'Clothing',
    icon: 'Shirt',
    prevIcon: 'shirt-male',
    category: CATEGORIES.PERSONAL,
    synonyms: ['clothing', 'apparel', 'fashion', 'clothes', 'shopping'],
  },

  // Education
  {
    name: 'School',
    icon: 'GraduationCap',
    prevIcon: 'school-building',
    category: CATEGORIES.EDUCATION,
    synonyms: [
      'school',
      'education',
      'learning',
      'academic',
      'studies',
      'graduation',
    ],
  },
  {
    name: 'Books',
    icon: 'BookOpen',
    prevIcon: 'book-library',
    category: CATEGORIES.EDUCATION,
    synonyms: ['books', 'textbooks', 'reading', 'study', 'literature'],
  },
  {
    name: 'Supplies',
    icon: 'PenTool',
    prevIcon: 'content-notebook-pencil',
    category: CATEGORIES.EDUCATION,
    synonyms: [
      'supplies',
      'materials',
      'school supplies',
      'stationery',
      'tools',
    ],
  },

  // Entertainment
  {
    name: 'Movies',
    icon: 'Film',
    prevIcon: 'movies-home',
    category: CATEGORIES.ENTERTAINMENT,
    synonyms: ['movies', 'cinema', 'films', 'entertainment', 'shows'],
  },
  {
    name: 'Music',
    icon: 'Music',
    prevIcon: 'music-note-2',
    category: CATEGORIES.ENTERTAINMENT,
    synonyms: ['music', 'audio', 'songs', 'entertainment', 'concerts'],
  },
  {
    name: 'Gaming',
    icon: 'Gamepad2',
    prevIcon: 'card-game-dice',
    category: CATEGORIES.ENTERTAINMENT,
    synonyms: ['games', 'gaming', 'video games', 'entertainment', 'recreation'],
  },
  {
    name: 'Streaming',
    icon: 'Tv',
    prevIcon: 'modern-tv-flat-screen',
    category: CATEGORIES.ENTERTAINMENT,
    synonyms: ['streaming', 'television', 'movies', 'shows', 'entertainment'],
  },
  {
    name: 'Sports',
    icon: 'Trophy',
    prevIcon: 'soccer-player-ball',
    category: CATEGORIES.ENTERTAINMENT,
    synonyms: ['sports', 'athletics', 'games', 'recreation', 'activities'],
  },

  // Travel & Vacation
  {
    name: 'Flights',
    icon: 'Plane',
    prevIcon: 'plane',
    category: CATEGORIES.TRAVEL,
    synonyms: ['flights', 'air travel', 'airplane', 'aviation', 'transport'],
  },
  {
    name: 'Hotel',
    icon: 'BedDouble',
    prevIcon: 'hotel-bunk-bed',
    category: CATEGORIES.TRAVEL,
    synonyms: ['hotel', 'lodging', 'accommodation', 'stay', 'room'],
  },
  {
    name: 'Luggage',
    icon: 'Luggage',
    prevIcon: 'baggage-plane',
    category: CATEGORIES.TRAVEL,
    synonyms: ['luggage', 'baggage', 'suitcase', 'travel gear', 'bags'],
  },
  {
    name: 'Passport',
    icon: 'FileCheck',
    prevIcon: 'passport-globe',
    category: CATEGORIES.TRAVEL,
    synonyms: [
      'passport',
      'documents',
      'travel',
      'identification',
      'international',
    ],
  },
  {
    name: 'Beach',
    icon: 'Umbrella',
    prevIcon: 'beach-palm-sunbed',
    category: CATEGORIES.TRAVEL,
    synonyms: ['beach', 'vacation', 'holiday', 'resort', 'relaxation'],
  },
  {
    name: 'Camping',
    icon: 'Tent',
    prevIcon: 'camping-tent-sleep',
    category: CATEGORIES.TRAVEL,
    synonyms: ['camping', 'outdoors', 'nature', 'recreation', 'adventure'],
  },

  // Family & Pets
  {
    name: 'Children',
    icon: 'Baby',
    prevIcon: 'family-baby',
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: ['children', 'kids', 'family', 'parenting', 'childcare'],
  },
  {
    name: 'Paw',
    icon: 'PawPrint',
    prevIcon: 'pets-paw-can',
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: ['pet food', 'supplies', 'pet care', 'animals', 'pet products'],
  },
  {
    name: 'Dog',
    icon: 'Dog',
    prevIcon: 'dog-leash',
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: ['pets', 'animals', 'dog', 'cat', 'pet care'],
  },
  {
    name: 'Cat',
    icon: 'Cat',
    prevIcon: 'cat-sitting',
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: ['cat', 'kitten', 'feline', 'pets', 'animals'],
  },
  {
    name: 'Fish',
    icon: 'Fish',
    prevIcon: 'fishing-fish',
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: ['fish', 'aquarium', 'pets', 'marine', 'aquatic'],
  },
  {
    name: 'Rabbit',
    icon: 'Rabbit',
    prevIcon: null,
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: ['rabbit', 'bunny', 'pets', 'animals', 'small pets'],
  },
  {
    name: 'Squirrel',
    icon: 'Squirrel',
    prevIcon: null,
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: ['squirrel', 'rodent', 'pets', 'animals', 'small pets'],
  },
  {
    name: 'Turtle',
    icon: 'Turtle',
    prevIcon: 'marine-mammal-turtle-1',
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: ['turtle', 'tortoise', 'reptile', 'pets', 'animals'],
  },
  {
    name: 'Activities',
    icon: 'CirclePlay',
    prevIcon: 'family-child-play',
    category: CATEGORIES.FAMILY_AND_PETS,
    synonyms: [
      'activities',
      'recreation',
      'family time',
      'entertainment',
      'fun',
    ],
  },

  // Special Occasions
  {
    name: 'Gifts',
    icon: 'Gift',
    prevIcon: 'gift-box',
    category: CATEGORIES.SPECIAL,
    synonyms: [
      'gifts',
      'presents',
      'giving',
      'special occasion',
      'celebration',
    ],
  },
  {
    name: 'Holidays',
    icon: 'Trees',
    prevIcon: 'christmas-tree',
    category: CATEGORIES.SPECIAL,
    synonyms: [
      'holidays',
      'christmas',
      'celebration',
      'seasonal',
      'festivities',
    ],
  },
  {
    name: 'Birthday',
    icon: 'Cake',
    prevIcon: 'cake-birthday',
    category: CATEGORIES.SPECIAL,
    synonyms: ['birthday', 'celebration', 'party', 'special occasion', 'event'],
  },
  {
    name: 'Wedding',
    icon: 'Heart',
    prevIcon: 'wedding-bride-groom',
    category: CATEGORIES.SPECIAL,
    synonyms: [
      'wedding',
      'marriage',
      'ceremony',
      'celebration',
      'special event',
    ],
  },
  {
    name: 'Party',
    icon: 'PartyPopper',
    prevIcon: 'party-balloons',
    category: CATEGORIES.SPECIAL,
    synonyms: ['party', 'celebration', 'event', 'entertainment', 'festivity'],
  },

  // Subscriptions & Regular Bills
  {
    name: 'AI Services',
    icon: 'Bot',
    prevIcon: null,
    category: CATEGORIES.SUBSCRIPTIONS,
    synonyms: [
      'bot',
      'AI',
      'artificial intelligence',
      'automation',
      'chatbot',
      'digital assistant',
    ],
    systemOnly: true,
  },
  {
    name: 'Streaming',
    icon: 'Monitor',
    prevIcon: 'screen',
    category: CATEGORIES.SUBSCRIPTIONS,
    synonyms: ['streaming', 'subscription', 'entertainment', 'media'],
  },
  {
    name: 'Software',
    icon: 'Binary',
    prevIcon: null,
    category: CATEGORIES.SUBSCRIPTIONS,
    synonyms: ['software', 'apps', 'subscription', 'digital', 'technology'],
  },
  {
    name: 'Insurance',
    icon: 'ShieldCheck',
    prevIcon: 'insurance-umbrella-heart',
    category: CATEGORIES.SUBSCRIPTIONS,
    synonyms: ['insurance', 'coverage', 'protection', 'policy', 'security'],
  },
  {
    name: 'Membership',
    icon: 'Badge',
    prevIcon: null,
    category: CATEGORIES.SUBSCRIPTIONS,
    synonyms: ['membership', 'subscription', 'recurring', 'club', 'access'],
  },

  // Tracking & Analysis
  {
    name: 'Budget',
    icon: 'ChartBar',
    prevIcon: null,
    category: CATEGORIES.TRACKING,
    synonyms: ['budget', 'planning', 'finance', 'tracking', 'management'],
  },
  {
    name: 'Goals',
    icon: 'Target',
    prevIcon: null,
    category: CATEGORIES.TRACKING,
    synonyms: ['goals', 'targets', 'objectives', 'planning', 'achievement'],
  },
  {
    name: 'Categories',
    icon: 'FolderKanban',
    prevIcon: null,
    category: CATEGORIES.TRACKING,
    synonyms: [
      'categories',
      'organization',
      'sorting',
      'groups',
      'classification',
    ],
  },
  {
    name: 'Calendar',
    icon: 'Calendar',
    prevIcon: null,
    category: CATEGORIES.TRACKING,
    synonyms: ['calendar', 'schedule', 'dates', 'planning', 'timeline'],
  },
  {
    name: 'Drag Handle',
    icon: 'GripHorizontal',
    prevIcon: null,
    systemOnly: true,
  },
];
