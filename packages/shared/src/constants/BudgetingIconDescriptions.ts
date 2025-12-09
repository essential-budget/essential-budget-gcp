/**
 * Default descriptions for BudgetingIcons, used for AI icon generation.
 * Maps icon name (PascalCase) to a descriptive prompt for AI generation.
 */
export const BUDGETING_ICON_DESCRIPTIONS: Record<string, string> = {
  // Furniture & Home
  Armchair: 'A comfortable armchair or lounge chair for furniture expenses',
  BedDouble: 'A double bed for bedroom or sleep-related expenses',
  House: 'A house representing rent or mortgage payments',

  // People & Family
  Baby: 'A baby for childcare or baby-related expenses',
  Users: 'A group of people for family or shared expenses',

  // Finance & Business
  Badge: 'A badge or ID card for membership or professional expenses',
  Briefcase: 'A briefcase for work or business expenses',
  Building: 'An office building for business or work expenses',
  Building2: 'A multi-story building for real estate or property expenses',
  ChartBar: 'A bar chart for analytics or investment tracking',
  CreditCard: 'A credit card for card-related transactions',
  DollarSign: 'A dollar sign for general income or money',
  Landmark: 'A bank or government building for financial institutions',
  PiggyBank: 'A piggy bank for savings or emergency fund',
  Receipt: 'A receipt for miscellaneous purchases or reimbursements',
  TrendingUp: 'An upward trend line for investments or growth',
  Vault: 'A secure vault for savings or high-value storage',
  Wallet: 'A wallet for cash or general spending',

  // Food & Beverages
  Beer: 'A beer mug for alcohol or bar expenses',
  Coffee: 'A steaming coffee cup for coffee shops or beverages',
  Pizza: 'A pizza slice for takeout or fast food',
  UtensilsCrossed: 'Crossed fork and knife for dining or restaurants',

  // Transportation
  Bike: 'A bicycle for cycling or eco-friendly transport',
  Bus: 'A bus for public transportation',
  Car: 'A car for transportation and vehicle expenses',
  CarTaxiFront: 'A taxi or rideshare vehicle for ride services',
  CircleParking: 'A parking sign for parking fees',
  Fuel: 'A gas pump for fuel or gas station expenses',
  Plane: 'An airplane for travel or flight expenses',
  TrainFront: 'A train for rail transportation',
  Luggage: 'Travel luggage for vacation or trip expenses',

  // Pets & Animals
  Cat: 'A cat for pet care expenses',
  Dog: 'A dog for pet care expenses',
  Fish: 'A fish for aquarium or pet expenses',
  PawPrint: 'A paw print for general pet expenses',
  Rabbit: 'A rabbit for small pet expenses',
  Squirrel: 'A squirrel for outdoor or nature-related expenses',
  Turtle: 'A turtle for exotic pet expenses',

  // Technology & Electronics
  Binary: 'Binary code for software or tech services',
  Bot: 'A robot for AI services or automation tools',
  Monitor: 'A computer monitor for electronics',
  Phone: 'A smartphone for mobile or phone expenses',
  Tv: 'A television for entertainment electronics',
  Wifi: 'A wifi signal for internet or connectivity services',

  // Entertainment & Hobbies
  BookOpen: 'An open book for reading or education',
  CirclePlay: 'A play button for streaming or media services',
  Film: 'A film reel for movies or cinema',
  Gamepad2: 'A game controller for gaming expenses',
  Music: 'A music note for music or audio services',
  PartyPopper: 'A party popper for celebrations or events',
  Tent: 'A camping tent for outdoor adventures',
  Trophy: 'A trophy for sports or competitions',

  // Health & Fitness
  Dumbbell: 'A dumbbell for gym or fitness expenses',
  Eye: 'An eye for vision or optical expenses',
  Heart: 'A heart for health or wellness expenses',
  Pill: 'A medicine pill for pharmacy or medication',
  Smile: 'A smiling face for dental or cosmetic care',
  Stethoscope: 'A stethoscope for medical or doctor visits',

  // Personal Care & Beauty
  Scissors: 'Scissors for haircuts or grooming',
  SprayCan: 'A spray can for beauty or personal care products',
  Shirt: 'A shirt for clothing or apparel',

  // Nature & Environment
  Droplet: 'A water droplet for water bills or utilities',
  Flower2: 'A flower for gardening or nature expenses',
  Trees: 'Trees for landscaping or outdoor expenses',
  Umbrella: 'An umbrella for insurance or rainy day fund',

  // Utilities & Home Services
  Key: 'A key for security or access services',
  Lock: 'A padlock for security services',
  Wrench: 'A wrench for repairs or maintenance',
  Zap: 'A lightning bolt for electricity or utilities',

  // Documents & Admin
  Calendar: 'A calendar for subscriptions or scheduled payments',
  FileCheck: 'A checked file for completed payments or taxes',
  FileText: 'A document for bills or paperwork',
  FolderKanban: 'A folder for project or work organization',

  // Gifts & Special
  Cake: 'A birthday cake for celebrations or special occasions',
  Diamond: 'A diamond for jewelry or luxury items',
  Gift: 'A wrapped gift for presents or donations',
  Handshake: 'A handshake for business deals or agreements',
  Sparkles: 'Sparkles for special or premium items',

  // Education & Learning
  GraduationCap: 'A graduation cap for education expenses',
  PenTool: 'A pen for writing or art supplies',

  // Miscellaneous
  GripHorizontal: 'Horizontal grip bars for miscellaneous items',
  Shield: 'A shield for insurance or protection',
  ShieldCheck: 'A checked shield for verified security or insurance',
  Target: 'A target for goals or savings targets',
  Trash2: 'A trash bin for waste or disposal fees',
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
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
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
