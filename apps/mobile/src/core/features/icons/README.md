# Icons Feature

The icons feature provides a comprehensive icon management system with automated generation and validation. It integrates Lucide React icons with the application's design system and provides domain-specific icon collections for budgeting categories.

## Overview

This feature provides:
- **Automated Icon Generation** - Script-based icon file generation from Lucide React
- **Icon Validation** - Ensures all used icons exist in the Lucide library
- **Domain-Specific Collections** - Curated icon sets for budgeting categories
- **Legacy Icon Mapping** - Migration support from previous icon systems
- **Search and Categorization** - Organized icon collections with search synonyms
- **Type Safety** - TypeScript enums for icon name validation

## Structure

```
src/core/features/icons/
├── README.md                      # This documentation
├── config/
│   └── BudgetIcons.ts            # Icon configuration and metadata
└── generated/                    # Auto-generated files (do not edit manually)
    ├── BudgetingIconMap.tsx      # Budget icon component map
    ├── BudgetingIcons.ts         # Budget icon enum
    ├── LucideIconMap.tsx         # Full Lucide icon map
    └── LucideIcons.ts            # Full Lucide icon enum
```

## Icon Generation System

### Generation Script
The icon generation is managed by `scripts/gen-icons.ts`:

```bash
# Generate all icon files
npm run gen-icons
```

The script performs the following operations:
1. **Reads Lucide Package** - Extracts all available icons from `node_modules/lucide-react`
2. **Validates Budget Icons** - Ensures all budget icons exist in Lucide library
3. **Generates Enums** - Creates TypeScript enums for icon names
4. **Creates Component Maps** - Generates icon component lookup maps
5. **Validates Output** - Confirms all generated files are syntactically correct

### Generated Files

#### BudgetingIcons.ts
Auto-generated enum containing only icons used in budgeting:

```typescript
/**
 * Auto-generated enum of Lucide icons used in budgeting categories.
 * Generated from BudgetingItems array.
 * Do not modify manually - use 'npm run gen-icons' to regenerate.
 * All icons have been validated against the Lucide icon set.
 */
export enum BudgetingIcons {
  Armchair = "Armchair",
  Baby = "Baby",
  Badge = "Badge",
  BedDouble = "BedDouble",
  Beer = "Beer",
  // ... more icons
}
```

#### BudgetingIconMap.tsx
Component map for efficient icon rendering:

```typescript
/**
 * Auto-generated icon map for budgeting-specific icons.
 * Contains only icons used in BudgetingItems.
 */
import { LucideIcon } from 'lucide-react';
import {
  Armchair as L_Armchair,
  Baby as L_Baby,
  // ... more imports
} from 'lucide-react';

const iconMap = new Map<string, LucideIcon>([
  [BudgetingIcons.Armchair, L_Armchair],
  [BudgetingIcons.Baby, L_Baby],
  // ... more mappings
]);

export function getBudgetingIcon(icon: BudgetingIcons | string): LucideIcon {
  if (typeof icon === 'string') {
    return iconMap.get(icon as BudgetingIcons) || L_X;
  }
  return iconMap.get(icon) || L_X;
}
```

#### LucideIcons.ts (Reference Only)
Complete Lucide icon enum for reference:

```typescript
/**
 * WARNING: FOR REFERENCE AND NODE SCRIPTS ONLY. 
 * DO NOT IMPORT IN REACT PROJECT - WILL BLOAT BUILD.
 * 
 * Enum containing all available Lucide icon names.
 * Auto-generated from lucide-react package.
 */
export enum LucideIcons {
  AArrowDown = "AArrowDown",
  AArrowUp = "AArrowUp",
  // ... 1000+ icons
}
```

## Icon Configuration

### BudgetIcons.ts
Central configuration file defining all budget-related icons:

```typescript
export interface BudgetIcon {
  name: string;           // Display name
  icon: string;           // Lucide icon name
  prevIcon?: string;      // Legacy icon for migration
  category?: string;      // Icon category
  synonyms?: string[];    // Search terms
  systemOnly?: boolean;   // Hidden from user selection
}

const CATEGORIES = {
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

export const BudgetIcons: BudgetIcon[] = [
  // Banking & Finance
  {
    name: 'Bank',
    icon: 'Landmark',
    prevIcon: 'saving-bank',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['bank', 'financial institution', 'savings', 'finance'],
  },
  {
    name: 'Credit Card',
    icon: 'CreditCard',
    prevIcon: 'credit-card',
    category: CATEGORIES.BANKING_AND_FINANCE,
    synonyms: ['credit', 'debit', 'card', 'payment', 'plastic'],
  },
  // ... more icons
];
```

### Icon Categories
Icons are organized into logical categories:

- **Banking & Finance** - Bank, credit cards, cash, investments
- **Business & Work** - Business, meetings, documents, handshakes
- **Housing** - Home, rent, mortgage, furniture, tools
- **Transportation** - Car, bus, train, fuel, parking
- **Utilities** - Electricity, water, internet, phone, trash
- **Food** - Groceries, restaurants, coffee, fast food
- **Healthcare** - Medical, hospital, dental, pharmacy
- **Personal** - Haircut, spa, gym, clothing
- **Education** - School, books, supplies
- **Entertainment** - Movies, music, gaming, sports
- **Travel** - Flights, hotels, luggage, camping
- **Family & Pets** - Children, dogs, cats, activities
- **Special** - Gifts, holidays, birthdays, weddings
- **Subscriptions** - Streaming, software, memberships
- **Tracking** - Budget, goals, categories, calendar

## Script Implementation

### Generation Process
The `scripts/gen-icons.ts` script implements the following workflow:

```typescript
async function generateIcons(): Promise<GeneratedFile[]> {
  // 1. Verify Lucide package exists
  await fs.access(INDEX_FILE);
  
  // 2. Read and parse Lucide exports
  const indexContent = await fs.readFile(INDEX_FILE, 'utf-8');
  const exportRegex = /export\s*{\s*default\s+as\s+(\w+)\s*}\s*from\s*'\.\/([^']+)\.js'/g;
  const iconNames = Array.from(indexContent.matchAll(exportRegex));
  
  // 3. Validate budget icons exist
  const budgetingIconNames = Array.from(new Set(BudgetIcons.map(item => item.icon)));
  const invalidIcons = budgetingIconNames.filter(
    icon => !iconNames.find(n => n.pascal === icon)
  );
  
  if (invalidIcons.length > 0) {
    throw new Error(`Invalid budgeting icons found: ${invalidIcons.join(', ')}`);
  }
  
  // 4. Generate all files
  await Promise.all([
    writeFile(LUCIDE_ENUM_FILE, lucideEnumContent),
    writeFile(BUDGETING_ENUM_FILE, budgetingEnumContent),
    writeFile(LUCIDE_MAP_FILE, lucideMapContent),
    writeFile(BUDGETING_MAP_FILE, budgetingMapContent),
  ]);
  
  return generatedFiles;
}
```

### Validation Features
- **Icon Existence** - Validates all budget icons exist in Lucide
- **Syntax Validation** - Ensures generated TypeScript is valid
- **Version Tracking** - Tracks Lucide React version used
- **Duplicate Detection** - Prevents duplicate icon entries
- **Build Integration** - Fails build if invalid icons found

## Usage

### Using Budget Icons
```typescript
import { getBudgetingIcon } from '@/core/features/icons/generated/BudgetingIconMap';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

const Component = () => {
  // Get icon component
  const IconComponent = getBudgetingIcon(BudgetingIcons.Landmark);
  
  return (
    <div>
      <IconComponent size={24} />
    </div>
  );
};
```

### Using Core Icon Component
```typescript
import { Icon } from '@/core/components/Icon';

const Component = () => {
  return (
    <div>
      {/* Using icon name */}
      <Icon icon="Landmark" size={24} />
      
      {/* Using enum */}
      <Icon icon={BudgetingIcons.Landmark} size={24} />
    </div>
  );
};
```

### Icon Search and Selection
```typescript
import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';

const searchIcons = (query: string) => {
  return BudgetIcons.filter(icon => 
    icon.synonyms?.some(synonym => 
      synonym.toLowerCase().includes(query.toLowerCase())
    ) || 
    icon.name.toLowerCase().includes(query.toLowerCase())
  );
};

const getCategoryIcons = (category: string) => {
  return BudgetIcons.filter(icon => icon.category === category);
};
```

## Migration Support

### Legacy Icon Support
The system supports migration from previous icon systems:

```typescript
interface BudgetIcon {
  name: string;
  icon: string;           // New Lucide icon name
  prevIcon?: string;      // Legacy icon for migration
  // ... other properties
}

// Migration example
const migrateLegacyIcon = (legacyIcon: string): string => {
  const budgetIcon = BudgetIcons.find(icon => icon.prevIcon === legacyIcon);
  return budgetIcon?.icon || 'X'; // Default fallback
};
```

### Data Migration
Icons can be migrated using the mapping:

```typescript
// Old data structure
const oldItem = {
  name: 'Rent',
  icon: 'real-estate-sign-rent' // Legacy icon
};

// Migration process
const migratedItem = {
  name: 'Rent',
  icon: 'Key' // New Lucide icon
};
```

## Performance Considerations

### Bundle Optimization
- **Tree Shaking** - Only imports used icons
- **Code Splitting** - Separate bundles for different icon sets
- **Lazy Loading** - Icons loaded on demand
- **Memoization** - Icon components memoized

### Memory Management
- **Component Reuse** - Single component instance per icon
- **Map Optimization** - Efficient icon lookup
- **Garbage Collection** - Proper cleanup of unused icons

## Development Workflow

### Adding New Icons
1. **Check Lucide Library** - Verify icon exists in Lucide React
2. **Update BudgetIcons.ts** - Add new icon configuration
3. **Run Generation** - Execute `npm run gen-icons`
4. **Test Integration** - Verify icon works in components
5. **Update Documentation** - Document new icon usage

### Updating Lucide Version
1. **Update Package** - `npm update lucide-react`
2. **Run Generation** - `npm run gen-icons`
3. **Check Validation** - Ensure all icons still valid
4. **Test Application** - Verify no breaking changes
5. **Update Documentation** - Note version changes

### Icon Validation
```typescript
// Validate all budget icons exist
const validateIcons = () => {
  const lucideIcons = getLucideIconNames();
  const budgetIcons = BudgetIcons.map(icon => icon.icon);
  
  const invalidIcons = budgetIcons.filter(
    icon => !lucideIcons.includes(icon)
  );
  
  if (invalidIcons.length > 0) {
    throw new Error(`Invalid icons: ${invalidIcons.join(', ')}`);
  }
};
```

## Error Handling

### Generation Errors
- **Missing Package** - Lucide React not installed
- **Invalid Icons** - Budget icons not found in Lucide
- **File Write Errors** - Permission or disk space issues
- **Syntax Errors** - Generated TypeScript invalid

### Runtime Errors
- **Missing Icons** - Fallback to default icon
- **Import Errors** - Graceful degradation
- **Component Errors** - Error boundary handling

## Testing

### Generation Testing
```typescript
describe('Icon Generation', () => {
  it('should generate valid TypeScript files', async () => {
    const files = await generateIcons();
    
    expect(files).toHaveLength(4);
    expect(files.every(f => f.type === 'created' || f.type === 'updated')).toBe(true);
  });
  
  it('should validate all budget icons exist', async () => {
    expect(() => validateBudgetIcons()).not.toThrow();
  });
});
```

### Component Testing
```typescript
describe('Icon Components', () => {
  it('should render budget icons correctly', () => {
    const IconComponent = getBudgetingIcon(BudgetingIcons.Landmark);
    const { container } = render(<IconComponent />);
    
    expect(container.querySelector('svg')).toBeInTheDocument();
  });
});
```

## Best Practices

### Icon Selection
- **Semantic Meaning** - Choose icons that represent the concept
- **Consistency** - Use similar styles within categories
- **Accessibility** - Ensure icons are recognizable
- **Cultural Sensitivity** - Consider international usage

### Performance
- **Lazy Loading** - Load icons on demand
- **Bundle Splitting** - Separate icon bundles
- **Caching** - Cache frequently used icons
- **Optimization** - Minimize bundle size

### Maintenance
- **Regular Updates** - Keep Lucide library updated
- **Icon Audits** - Review unused icons
- **Documentation** - Keep docs current
- **Testing** - Maintain test coverage

## Integration Points

### Core Components
- **Icon Component** - Base icon rendering component
- **IconPicker** - Icon selection interface
- **Category Management** - Icon categorization
- **Search System** - Icon search functionality

### External Dependencies
- **Lucide React** - Icon library source
- **TypeScript** - Type safety and validation
- **Node.js** - Generation script runtime
- **File System** - Icon file management

This comprehensive icon management system provides a robust foundation for consistent, maintainable icon usage throughout the application while supporting future growth and migration needs.