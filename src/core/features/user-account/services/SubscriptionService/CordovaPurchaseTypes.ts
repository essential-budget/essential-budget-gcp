// Types for cordova-plugin-purchase

declare global {
  interface Window {
    CdvPurchase: {
      store: Store;
      Platform: {
        GOOGLE_PLAY: string;
        APPLE_APPSTORE: string;
      };
      ProductType: {
        CONSUMABLE: string;
        NON_CONSUMABLE: string;
        PAID_SUBSCRIPTION: string;
        FREE_SUBSCRIPTION: string;
      };
    };
  }
}

export interface Store {
  register(product: ProductDefinition): void;
  initialize(platforms: PlatformDefinition[]): Promise<void>;
  when(query: string): ProductQueryBuilder;
  get(productId: string): Product | undefined;
  order(productId: string): Promise<void>;
  owned(productId: string): boolean;
  refresh(): Promise<void>;
}

export interface ProductDefinition {
  id: string;
  type: string;
  platform?: string;
}

export interface PlatformDefinition {
  platform: string;
  options?: any;
}

export interface Product {
  id: string;
  title: string;
  description: string;
  pricing: {
    price: string;
    priceMicros: number;
    currency: string;
  };
  subscriptionPeriod?: string;
  state: string;
  canPurchase: boolean;
  owned: boolean;
  type: string;
  platform: string;
}

export interface ProductQueryBuilder {
  productUpdated(callback: (product: Product) => void): ProductQueryBuilder;
  approved(callback: (product: Product) => void): ProductQueryBuilder;
  verified(
    callback: (product: Product, receipt: Receipt) => void,
  ): ProductQueryBuilder;
  cancelled(callback: (product: Product) => void): ProductQueryBuilder;
  error(callback: (error: any) => void): ProductQueryBuilder;
}

export interface Receipt {
  id: string;
  productId: string;
  transactionId: string;
  purchaseDate: Date;
  data: any;
}
