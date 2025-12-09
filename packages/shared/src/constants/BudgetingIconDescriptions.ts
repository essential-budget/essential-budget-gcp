/**
 * Default descriptions for BudgetingIcons, used for AI icon generation.
 * Maps icon name (PascalCase) to a descriptive prompt for AI generation.
 */
export const BUDGETING_ICON_DESCRIPTIONS: Record<string, string> = {
  // Furniture & Home
  Armchair: 'A comfortable armchair or lounge chair',
  BedDouble: 'A double bed for bedroom',
  House: 'House',

  // People & Family
  Baby: 'A baby',
  Users: 'Two people',

  // Finance & Business
  Badge: 'A badge or ID card',
  Briefcase: 'A briefcase',
  Building: 'An office building',
  Building2: 'A multi-story building',
  ChartBar: 'A bar chart',
  CreditCard: 'A credit card',
  DollarSign: 'A dollar sign',
  Landmark: 'A bank or government building',
  PiggyBank: 'A piggy bank',
  Receipt: 'A receipt',
  TrendingUp: 'An upward trend line',
  Vault: 'A secure vault',
  Wallet: 'A wallet',

  // Food & Beverages
  Beer: 'A beer mug',
  Coffee: 'A steaming coffee cup',
  Pizza: 'A pizza slice',
  UtensilsCrossed: 'Crossed fork and knife for dining',

  // Transportation
  Bike: 'A bicycle',
  Bus: 'A bus',
  Car: 'A car',
  CarTaxiFront: 'A taxi or rideshare vehicle',
  CircleParking: 'A parking sign for parking fees',
  Fuel: 'A gas pump',
  Plane: 'An airplane for travel',
  TrainFront: 'A train',
  Luggage: 'Travel luggage',

  // Pets & Animals
  Cat: 'A cat or kitten',
  Dog: 'A dog or puppy',
  Fish: 'A fish',
  PawPrint: 'A paw print',
  Rabbit: 'A rabbit',
  Squirrel: 'A squirrel',
  Turtle: 'A turtle',

  // Technology & Electronics
  Binary: 'Binary code for software',
  Bot: 'A robot',
  Monitor: 'A computer monitor',
  Phone: 'A smartphone',
  Tv: 'A television',
  Wifi: 'A wifi signal',

  // Entertainment & Hobbies
  BookOpen: 'An open book',
  CirclePlay: 'A play button for streaming or media services',
  Film: 'A film reel for movies or cinema',
  Gamepad2: 'A game controller for gaming',
  Music: 'A music note',
  PartyPopper: 'A party popper for celebrations or events',
  Tent: 'A camping tent',
  Trophy: 'A trophy',

  // Health & Fitness
  Dumbbell: 'A dumbbell for gym',
  Eye: 'An eye',
  Heart: 'A heart',
  Pill: 'A medicine pill',
  Smile: 'A smiling face',
  Stethoscope: 'A stethoscope',

  // Personal Care & Beauty
  Scissors: 'Scissors for haircuts or grooming',
  SprayCan: 'A spray can for beauty or personal care products',
  Shirt: 'A shirt',

  // Nature & Environment
  Droplet: 'A water droplet for water utilities',
  Flower2: 'A flower',
  Trees: 'Trees outdoors',
  Umbrella: 'An umbrella',

  // Utilities & Home Services
  Key: 'A key',
  Lock: 'A padlock',
  Wrench: 'A wrench',
  Zap: 'A lightning bolt',

  // Documents & Admin
  Calendar: 'A calendar',
  FileCheck: 'A checked file',
  FileText: 'A document for bills or paperwork',
  FolderKanban: 'A folder for project or work organization',

  // Gifts & Special
  Cake: 'A birthday cake',
  Diamond: 'A diamond',
  Gift: 'A wrapped gift',
  Handshake: 'A handshake',
  Sparkles: 'Sparkles',

  // Education & Learning
  GraduationCap: 'A graduation cap',
  PenTool: 'A pen',

  // Miscellaneous
  GripHorizontal: 'Horizontal grip bars',
  Shield: 'A shield for insurance or protection',
  ShieldCheck: 'A checked shield for verified security or insurance',
  Target: 'A target for goals',
  Trash2: 'A trash bin',
};

/**
 * Converts a PascalCase icon name to kebab-case key.
 * Example: "ShoppingCart" -> "shopping-cart"
 */
export function iconNameToKey(iconName: string): string {
  return iconName
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

/**
 * Converts a kebab-case key back to PascalCase icon name.
 * Example: "shopping-cart" -> "ShoppingCart"
 */
export function keyToIconName(key: string): string {
  return key
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
}

/**
 * Converts a PascalCase icon name to a human-readable name.
 * Example: "ShoppingCart" -> "Shopping Cart"
 */
export function iconNameToDisplayName(iconName: string): string {
  return iconName
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/(\d+)/g, ' $1');
}

/**
 * Gets the default description for a budgeting icon.
 * Falls back to a generic description if not found.
 */
export function getIconDescription(iconName: string): string {
  return (
    BUDGETING_ICON_DESCRIPTIONS[iconName] ||
    `A ${iconNameToDisplayName(iconName).toLowerCase()} icon`
  );
}
