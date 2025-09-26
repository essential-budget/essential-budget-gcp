/**
 * Frontend type definitions matching the mobile app's type structure.
 * These types use abbreviated field names as defined in the mobile app.
 * The repository layer will map between these and the database snake_case fields.
 */

export interface User {
  id: string;
  eml?: string; // email address
  nm?: string; // display name
  prv?: string; // firebase auth provider
  loc?: string; // user's selected locale (en-US by default)
  in?: Date; // last login date/time
  up?: Date; // sign up date/time
  x?: boolean; // indicates soft delete
  ddt?: Date; // Deletion date (for soft deletes)
  emlPref?: {
    optOut?: boolean; // opt out of all emails
    svcUpdates?: boolean; // opt out of service updates
    features?: boolean; // opt out of feature announcements
  };
  subscription?: {
    status: 'free' | 'premium' | 'trial' | 'active' | 'canceled' | 'past_due' | 'paused';
    source?: 'stripe' | 'google_play' | 'app_store';
    expiresAt?: Date;
    stripeCustomerId?: string;
    stripeSubscriptionId?: string;
  };
  aiPreferences?: {
    aiEnabled?: boolean;
    provider: 'openai' | 'gemini';
    reasoningLevel: 'minimal' | 'low' | 'medium' | 'high';
  };
}

export interface Settings {
  id?: string; // same as the user id
  bgt?: string; // last selected budget id
  plnHd?: number; // planner header type (0-5)
}

export interface Budget {
  id: string;
  usr: string; // user id
  nm: string; // name
  cur: string; // currency
  sort: number; // sort order
  x?: boolean; // soft deleted if true
  ddt?: string; // date it was soft deleted
  ai?: boolean; // AI-generated budget indicator
  int?: boolean; // Integrated AI indicator
}

export interface Account {
  id: string;
  bgt: string; // budget id
  nm: string; // name
  des: string; // description
  bal: number; // balance
  clr?: string; // foreground color
  bg?: string; // background color
  icn?: string; // icon name
  sort: number; // sort order
}

export interface Category {
  id: string;
  bgt: string; // budget id
  typ: 'I' | 'E'; // Income or Expense
  nm: string; // name
  des?: string; // description
  icn?: string; // icon name
  clr?: string; // foreground color
  bg?: string; // background color
  sort?: number; // sort order
  par?: string; // parent category id
  children?: Category[]; // runtime only, not persisted
}

export interface Item {
  id: string;
  bgt: string; // budget id
  nm: string; // name
  des?: string; // description
  act: string; // account id
  cat: string; // category id
  auto: boolean; // auto-pay indicator
  sort: number; // sort order
  bnk?: string; // bank description (premium)
  trk?: boolean; // track actual spending
  del?: number[]; // deleted positions
  res?: number[]; // resolved positions
  txHsh?: Array<{
    h: string; // SHA256 hash
    d: Date; // processed date
  }>;
  sch: Schedule[]; // schedules (runtime, not persisted)
  category: Category; // runtime only
  account: Account; // runtime only
}

export interface Schedule {
  amt: number; // amount
  rep?: boolean; // repeats
  weekly?: boolean; // weekly (false = monthly)
  evy?: number; // interval
  on?: Date; // one-time date
  dts?: number[]; // monthly dates (1-31, 32=last)
  beg?: Date; // start date
  hasEnd?: boolean; // has end date
  end?: Date; // end date
  dys?: number[]; // weekdays (1=Sunday)
  // Form control fields - not saved
  onDate?: Date;
  begDate?: Date;
  endDate?: Date;
}

export interface ItemEventChange {
  id: string;
  budgetId: string;
  itemId: string;
  pos: number; // position
  nm?: string; // name
  des?: string; // description
  cat?: string; // category id
  act?: string; // account id
  sort?: number; // sort order
  amt?: number; // amount
  sts?: 'S' | 'P' | 'R' | 'D'; // status
  payOn?: Date; // pay on date
  pdOn?: Date; // paid date
  txs?: Array<{
    id: string;
    amount: number;
    date: Date;
    description?: string;
  }>;
}

export interface HistoryItem {
  id: string;
  sts: 'R' | 'D'; // Resolved or Deleted
  dt: Date; // date
  bgtId?: string; // budget id
  itmId: string; // item id
  pos: number; // position
  due: Date; // due date
  nm: string; // name
  des?: string; // description
  amt: number; // amount
  pd?: Date; // paid date
  bgtAmt?: number; // budgeted amount
  actId?: string; // account id
  actNm?: string; // account name
  catId: string; // category id
  catTyp: string; // category type
  catNm: string; // category name
  fullTextIndex?: string[]; // search terms
  itmHash?: string; // item hash
  actHash?: string; // account hash
  catHash?: string; // category hash
  chg?: ItemEventChange; // change record
  txHsh?: string; // transaction hash
  clr?: string; // foreground color
  bg?: string; // background color
  icn?: string; // icon name
}

export interface BudgetShare {
  id: string;
  budget_id: string;
  shared_by_user_id: string;
  shared_with_email: string;
  shared_with_user_id?: string;
  permission: 'view' | 'edit' | 'admin';
  accepted_at?: Date;
  expires_at?: Date;
  created_at: Date;
  budget_name?: string;
  shared_by_name?: string;
  shared_by_email?: string;
}