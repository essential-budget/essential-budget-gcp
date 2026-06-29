#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

// Parse command line arguments
const args = process.argv.slice(2);
const targetSizeKB = parseInt(args[0]) || 1000; // Default to ~1MB (1000KB)
const format = args[1] || 'csv'; // csv or tsv
const outputDir = path.join(
  __dirname,
  '..',
  'apps',
  'mobile',
  'test-data',
  'test-bank-files',
);

// Ensure output directory exists
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

// Bank names for variety
const banks = [
  'Chase',
  'Bank of America',
  'Wells Fargo',
  'CitiBank',
  'US Bank',
];
const accountTypes = ['Checking', 'Savings', 'Money Market'];

// Transaction categories and descriptions
const categories = {
  Groceries: [
    'WALMART',
    'TARGET',
    'KROGER',
    'WHOLE FOODS',
    'TRADER JOES',
    'SAFEWAY',
  ],
  Restaurants: [
    'STARBUCKS',
    'MCDONALDS',
    'CHIPOTLE',
    'SUBWAY',
    'PIZZA HUT',
    'OLIVE GARDEN',
  ],
  Gas: ['SHELL', 'CHEVRON', 'BP', 'EXXON', 'MOBIL', 'TEXACO'],
  Utilities: [
    'ELECTRIC COMPANY',
    'WATER DEPT',
    'GAS COMPANY',
    'INTERNET PROVIDER',
    'PHONE BILL',
  ],
  Entertainment: [
    'NETFLIX',
    'SPOTIFY',
    'AMAZON PRIME',
    'DISNEY+',
    'HULU',
    'MOVIE THEATER',
  ],
  Shopping: [
    'AMAZON.COM',
    'BEST BUY',
    'HOME DEPOT',
    'LOWES',
    'MACYS',
    'NORDSTROM',
  ],
  Transfer: [
    'ZELLE TRANSFER',
    'VENMO',
    'PAYPAL',
    'WIRE TRANSFER',
    'ACH TRANSFER',
  ],
  ATM: ['ATM WITHDRAWAL', 'ATM DEPOSIT', 'CASH WITHDRAWAL'],
  Healthcare: [
    'CVS PHARMACY',
    'WALGREENS',
    'DOCTORS OFFICE',
    'HOSPITAL',
    'DENTIST',
  ],
  Insurance: [
    'AUTO INSURANCE',
    'HOME INSURANCE',
    'LIFE INSURANCE',
    'HEALTH INSURANCE',
  ],
  Income: [
    'PAYROLL DEPOSIT',
    'DIRECT DEPOSIT',
    'EMPLOYER DEPOSIT',
    'SALARY DEPOSIT',
  ],
};

// Recurring transactions configuration
const recurringTransactions = {
  monthly: [
    {
      description: 'NETFLIX SUBSCRIPTION',
      category: 'Entertainment',
      amount: -15.99,
      day: 1,
    },
    {
      description: 'SPOTIFY PREMIUM',
      category: 'Entertainment',
      amount: -9.99,
      day: 5,
    },
    {
      description: 'INTERNET COMCAST',
      category: 'Utilities',
      amount: -89.99,
      day: 15,
    },
    {
      description: 'VERIZON WIRELESS',
      category: 'Utilities',
      amount: -125.0,
      day: 20,
    },
    {
      description: 'ELECTRIC COMPANY',
      category: 'Utilities',
      amount: -150.0,
      day: 25,
    },
    {
      description: 'WATER DEPT',
      category: 'Utilities',
      amount: -45.0,
      day: 25,
    },
    {
      description: 'STATE FARM AUTO INS',
      category: 'Insurance',
      amount: -145.5,
      day: 10,
    },
    {
      description: 'MORTGAGE PAYMENT',
      category: 'Transfer',
      amount: -2150.0,
      day: 1,
    },
    {
      description: 'EMPLOYER DIRECT DEPOSIT',
      category: 'Income',
      amount: 3500.0,
      day: 15,
    },
    {
      description: 'EMPLOYER DIRECT DEPOSIT',
      category: 'Income',
      amount: 3500.0,
      day: 30,
    },
  ],
  quarterly: [
    {
      description: 'HOME INSURANCE QUARTERLY',
      category: 'Insurance',
      amount: -450.0,
      months: [3, 6, 9, 12],
      day: 15,
    },
    {
      description: 'HOA DUES',
      category: 'Transfer',
      amount: -375.0,
      months: [1, 4, 7, 10],
      day: 1,
    },
    {
      description: 'WATER SOFTENER SERVICE',
      category: 'Utilities',
      amount: -85.0,
      months: [2, 5, 8, 11],
      day: 10,
    },
    {
      description: 'QUARTERLY BONUS',
      category: 'Income',
      amount: 2500.0,
      months: [3, 6, 9, 12],
      day: 25,
    },
  ],
  yearly: [
    {
      description: 'PROPERTY TAX',
      category: 'Transfer',
      amount: -4500.0,
      month: 12,
      day: 31,
    },
    {
      description: 'VEHICLE REGISTRATION',
      category: 'Transfer',
      amount: -285.0,
      month: 7,
      day: 15,
    },
    {
      description: 'AMAZON PRIME ANNUAL',
      category: 'Entertainment',
      amount: -139.0,
      month: 5,
      day: 12,
    },
    {
      description: 'COSTCO MEMBERSHIP',
      category: 'Shopping',
      amount: -120.0,
      month: 3,
      day: 1,
    },
    {
      description: 'LIFE INSURANCE ANNUAL',
      category: 'Insurance',
      amount: -1200.0,
      month: 6,
      day: 1,
    },
    {
      description: 'TAX REFUND',
      category: 'Income',
      amount: 3200.0,
      month: 4,
      day: 15,
    },
    {
      description: 'ANNUAL BONUS',
      category: 'Income',
      amount: 8500.0,
      month: 12,
      day: 20,
    },
  ],
};

// Get random element from array
function getRandomElement(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

// Generate random amount
function getRandomAmount(min = -500, max = 1000) {
  const amount = (Math.random() * (max - min) + min).toFixed(2);
  return parseFloat(amount);
}

// Generate random date within range
function generateDate(startDate, dayOffset) {
  const date = new Date(startDate);
  date.setDate(date.getDate() + dayOffset);
  return date;
}

// Format date based on bank style
function formatDate(date, style = 'MM/DD/YYYY') {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const year = date.getFullYear();

  switch (style) {
    case 'MM/DD/YYYY':
      return `${month}/${day}/${year}`;
    case 'MM-DD-YYYY':
      return `${month}-${day}-${year}`;
    case 'YYYY-MM-DD':
      return `${year}-${month}-${day}`;
    default:
      return `${month}/${day}/${year}`;
  }
}

// Check if a recurring transaction should occur on this date
function getRecurringTransactions(date, dateFormat) {
  const transactions = [];
  const day = date.getDate();
  const month = date.getMonth() + 1; // JavaScript months are 0-indexed

  // Check monthly transactions
  for (const recurring of recurringTransactions.monthly) {
    // Allow ±1 day flexibility for weekends/holidays
    if (Math.abs(day - recurring.day) <= 1) {
      transactions.push({
        description: recurring.description,
        category: recurring.category,
        amount: recurring.amount,
        isRecurring: true,
      });
    }
  }

  // Check quarterly transactions
  for (const recurring of recurringTransactions.quarterly) {
    if (
      recurring.months.includes(month) &&
      Math.abs(day - recurring.day) <= 1
    ) {
      transactions.push({
        description: recurring.description,
        category: recurring.category,
        amount: recurring.amount,
        isRecurring: true,
      });
    }
  }

  // Check yearly transactions
  for (const recurring of recurringTransactions.yearly) {
    if (recurring.month === month && Math.abs(day - recurring.day) <= 1) {
      transactions.push({
        description: recurring.description,
        category: recurring.category,
        amount: recurring.amount,
        isRecurring: true,
      });
    }
  }

  return transactions;
}

// Generate a single transaction (going backward in time)
function generateTransaction(
  date,
  currentBalance,
  dateFormat,
  isReverse = true,
  recurringData = null,
) {
  let description, category, amount;

  if (recurringData) {
    // Use recurring transaction data
    description = recurringData.description;
    category = recurringData.category;
    amount = recurringData.amount;
  } else {
    // Generate random transaction
    const categoryKeys = Object.keys(categories);
    category = getRandomElement(categoryKeys);
    const descriptions = categories[category];
    description = getRandomElement(descriptions);

    // Add some randomness to description
    const suffixes = [
      '',
      ' #' + Math.floor(Math.random() * 9999),
      ' - ONLINE',
      ' - IN STORE',
      '',
    ];
    description = description + getRandomElement(suffixes);

    // Determine if credit or debit (70% debits, 30% credits)
    const isDebit = Math.random() > 0.3;
    amount = isDebit
      ? -Math.abs(getRandomAmount(5, 500))
      : Math.abs(getRandomAmount(50, 2000));
  }

  // When going backward in time, we need to reverse the balance calculation
  // Current balance is the balance AFTER this transaction
  // So previous balance = current balance - amount
  const previousBalance = isReverse
    ? (currentBalance - amount).toFixed(2)
    : (currentBalance + amount).toFixed(2);

  // Random transaction ID
  const transactionId =
    'TXN' + Math.random().toString(36).substr(2, 9).toUpperCase();

  return {
    date: formatDate(date, dateFormat),
    description: description,
    category: category,
    amount: amount.toFixed(2),
    balance: currentBalance.toFixed(2), // This is the balance AFTER the transaction
    transactionId: transactionId,
    type: amount < 0 ? 'Debit' : 'Credit',
    previousBalance: previousBalance, // Track for next iteration
  };
}

// Generate CSV content
function generateCSV(transactions, bankName) {
  const headers = [
    'Date',
    'Description',
    'Category',
    'Type',
    'Amount',
    'Balance',
    'Transaction ID',
  ];
  let content = headers.join(',') + '\n';

  for (const transaction of transactions) {
    const row = [
      transaction.date,
      `"${transaction.description}"`, // Quote description in case it contains commas
      transaction.category,
      transaction.type,
      transaction.amount,
      transaction.balance,
      transaction.transactionId,
    ];
    content += row.join(',') + '\n';
  }

  return content;
}

// Generate TSV content
function generateTSV(transactions, bankName) {
  const headers = [
    'Date',
    'Description',
    'Category',
    'Type',
    'Amount',
    'Balance',
    'Transaction ID',
  ];
  let content = headers.join('\t') + '\n';

  for (const transaction of transactions) {
    const row = [
      transaction.date,
      transaction.description,
      transaction.category,
      transaction.type,
      transaction.amount,
      transaction.balance,
      transaction.transactionId,
    ];
    content += row.join('\t') + '\n';
  }

  return content;
}

// Main function to generate file
function generateTestFile(targetSizeKB, format) {
  const bank = getRandomElement(banks);
  const accountType = getRandomElement(accountTypes);
  const dateFormat = getRandomElement([
    'MM/DD/YYYY',
    'MM-DD-YYYY',
    'YYYY-MM-DD',
  ]);

  // Start date (today)
  const startDate = new Date();

  // End date (up to 2 years ago, but we'll limit based on file size)
  const endDate = new Date();
  endDate.setFullYear(endDate.getFullYear() - 2);

  // Initial balance (we'll work backward)
  let balance = parseFloat((Math.random() * 10000 + 1000).toFixed(2));

  const transactions = [];
  let currentDate = new Date(startDate);
  let content = '';
  let currentSizeKB = 0;

  // Calculate approximate transactions needed based on average transaction size
  const avgTransactionSize = 75; // bytes per transaction (approximate)
  const targetBytes = targetSizeKB * 1024;
  const estimatedTransactions = Math.ceil(targetBytes / avgTransactionSize);
  const daysAvailable = Math.floor(
    (startDate - endDate) / (1000 * 60 * 60 * 24),
  );
  const transactionsPerDay = Math.max(
    3,
    Math.ceil(estimatedTransactions / daysAvailable) * 2,
  ); // Multiply by 2 for safety margin

  // Generate transactions until we reach target size or hit 2 year limit
  while (currentSizeKB < targetSizeKB && currentDate > endDate) {
    // First, check for recurring transactions on this date
    const recurringForToday = getRecurringTransactions(currentDate, dateFormat);

    // Add all recurring transactions for this date
    for (const recurring of recurringForToday) {
      const transaction = generateTransaction(
        currentDate,
        balance,
        dateFormat,
        true,
        recurring,
      );
      balance = parseFloat(transaction.previousBalance);
      transactions.push(transaction);
    }

    // Generate additional random transactions for the day
    const baseTransactionsPerDay = Math.max(
      1,
      transactionsPerDay - recurringForToday.length,
    );
    const dailyTransactions = Math.min(
      baseTransactionsPerDay,
      Math.ceil(Math.random() * baseTransactionsPerDay * 1.5),
    );

    for (let i = 0; i < dailyTransactions; i++) {
      const transaction = generateTransaction(
        currentDate,
        balance,
        dateFormat,
        true,
        null,
      );
      balance = parseFloat(transaction.previousBalance); // Use the previous balance for next iteration
      transactions.push(transaction);

      // Check size every 50 transactions for better accuracy
      if (transactions.length % 50 === 0) {
        if (format === 'tsv') {
          content = generateTSV(transactions, bank);
        } else {
          content = generateCSV(transactions, bank);
        }
        currentSizeKB = Buffer.byteLength(content, 'utf8') / 1024;

        // Stop if we've reached target size
        if (currentSizeKB >= targetSizeKB) {
          break;
        }
      }
    }

    // Stop if we've reached target size
    if (currentSizeKB >= targetSizeKB) {
      break;
    }

    // Move to previous day (sometimes skip a day for weekends)
    currentDate.setDate(currentDate.getDate() - (Math.random() > 0.7 ? 2 : 1));
  }

  // Final content generation
  if (format === 'tsv') {
    content = generateTSV(transactions, bank);
  } else {
    content = generateCSV(transactions, bank);
  }
  currentSizeKB = Buffer.byteLength(content, 'utf8') / 1024;

  // Generate filename
  const timestamp = Date.now();
  const fileName = `${bank.toLowerCase().replace(/ /g, '-')}-${accountType.toLowerCase()}-${timestamp}.${format}`;
  const filePath = path.join(outputDir, fileName);

  // Write file
  fs.writeFileSync(filePath, content);

  const fileSizeKB = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(2);
  const fileSizeMB = (fileSizeKB / 1024).toFixed(2);

  console.log(`✅ Generated test file: ${fileName}`);
  console.log(`   Bank: ${bank}`);
  console.log(`   Account Type: ${accountType}`);
  console.log(`   Transactions: ${transactions.length}`);
  console.log(`   File Size: ${fileSizeKB} KB (${fileSizeMB} MB)`);
  console.log(`   Format: ${format.toUpperCase()}`);
  console.log(`   Location: ${filePath}`);

  return filePath;
}

// Generate multiple files if requested
function main() {
  console.log('\n📊 Transaction Test File Generator');
  console.log('=====================================');
  console.log(
    `Target Size: ~${targetSizeKB} KB (${(targetSizeKB / 1024).toFixed(2)} MB)`,
  );
  console.log(`Format: ${format.toUpperCase()}`);
  console.log(`Output Directory: ${outputDir}`);
  console.log('');

  // Check if user wants multiple files
  const fileCount = parseInt(args[2]) || 1;

  for (let i = 0; i < fileCount; i++) {
    generateTestFile(targetSizeKB, format);
    if (i < fileCount - 1) {
      console.log(''); // Add spacing between files
    }
  }

  console.log('\n✨ Generation complete!');
  console.log('\nUsage:');
  console.log(
    '  node scripts/generate-test-transactions.js [sizeKB] [format] [count]',
  );
  console.log('\nExamples:');
  console.log(
    '  node scripts/generate-test-transactions.js 1000      # 1MB CSV file',
  );
  console.log(
    '  node scripts/generate-test-transactions.js 500 tsv   # 500KB TSV file',
  );
  console.log(
    '  node scripts/generate-test-transactions.js 1000 csv 3 # Three 1MB CSV files',
  );
}

// Run the script
main();
