import { useState } from 'react';
import { IntelligentTransactionParser } from '@my-eb-app/shared';
import { toNormalizedCSV } from '@/core/utils/csvNormalization';

export interface ParsedTransactionData {
  date: string;
  description: string;
  amount: number;
  balance?: number;
  hash: string;
  index: number;
}

export function useFileHandling(
  aiType: 'CopyPrompt' | 'Integrated',
  userIsPremium: boolean,
) {
  const [transactionText, setTransactionText] = useState('');
  const [fileNames, setFileNames] = useState<string[]>([]);
  const [accountNames, setAccountNames] = useState<{
    [fileName: string]: string;
  }>({});
  const [fileContents, setFileContents] = useState<{
    [fileName: string]: string;
  }>({});
  const [fileSizes, setFileSizes] = useState<{ [fileName: string]: number }>(
    {},
  );
  // Cache parsed transactions to avoid re-parsing and hash regeneration
  const [parsedTransactionsByFile, setParsedTransactionsByFile] = useState<{
    [fileName: string]: ParsedTransactionData[];
  }>({});
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState('');

  /**
   * Returns null when the content looks like a transaction file, otherwise a
   * reason phrased to follow the file name ("statement.csv appears to be
   * empty"). It must not set the error itself: the caller is the only place
   * that knows which file is being read, and an earlier version set a
   * specific reason here that the caller then overwrote with a generic one.
   */
  const describeInvalidFile = (content: string): string | null => {
    const lines = content.split('\n').filter((line) => line.trim());

    if (lines.length < 1) {
      return 'appears to be empty';
    }

    const delimiters = [',', '\t', '|', ';'];
    let detectedDelimiter = '';
    let maxColumns = 0;

    for (const delimiter of delimiters) {
      const firstLine = lines[0].split(delimiter);
      if (firstLine.length >= 2) {
        if (lines.length === 1) {
          maxColumns = firstLine.length;
          detectedDelimiter = delimiter;
          break;
        }

        const columnCounts = lines
          .slice(0, Math.min(10, lines.length))
          .map((line) => line.split(delimiter).length);
        const avgColumns =
          columnCounts.reduce((a, b) => a + b, 0) / columnCounts.length;

        if (avgColumns >= 2 && firstLine.length > maxColumns) {
          maxColumns = firstLine.length;
          detectedDelimiter = delimiter;
        }
      }
    }

    if (!detectedDelimiter) {
      return 'does not look like a delimited file. Export it from your bank as CSV and try again.';
    }

    const hasDatePattern = lines.some((line) =>
      /\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}/.test(
        line,
      ),
    );

    const hasAmountPattern = lines.some((line) =>
      /[$\-+]?\d+\.?\d*|\d+\.?\d*[$\-+]/.test(line),
    );

    if (!hasDatePattern || !hasAmountPattern) {
      return 'does not appear to contain transaction data (no dates or amounts found). Check that you exported transaction history rather than a summary.';
    }

    return null;
  };

  const handleFileSelect = async (
    files: FileList | File[],
    append: boolean = false,
    mode: 'budget' | 'accounts' | 'planner' = 'budget',
    budgetAccounts?: any[],
  ) => {
    const fileArray = Array.from(files);

    if (fileArray.length === 0) return;

    const totalFiles = append
      ? fileNames.length + fileArray.length
      : fileArray.length;
    if (totalFiles > 3) {
      setError(
        `Cannot add ${fileArray.length} more file(s). Maximum 3 files allowed.`,
      );
      return;
    }

    setError('');

    const validExtensions = ['.csv', '.tsv', '.txt'];
    const usingIntegratedAI = aiType === 'Integrated' && userIsPremium;
    // Both Copy Prompt and Integrated AI use 200KB limit
    const maxSizePerFile = 200 * 1024; // 200KB per file
    const maxTotalSize = 600 * 1024; // 600KB total

    const validFiles: File[] = [];
    const fileContentArray: {
      normalizedContent: string;
      transactions: ParsedTransactionData[];
    }[] = [];

    let currentTotalSize = 0;
    if (append) {
      Object.values(fileContents).forEach((content) => {
        currentTotalSize += new Blob([content]).size;
      });
    }

    let newFilesTotalSize = 0;
    for (const file of fileArray) {
      const fileName = file.name.toLowerCase();
      const hasValidExtension = validExtensions.some((ext) =>
        fileName.endsWith(ext),
      );

      if (!hasValidExtension && !file.type.includes('text')) {
        setError(`${file.name} is not a valid CSV, TSV, or TXT file`);
        return;
      }

      if (file.size > maxSizePerFile) {
        const sizeInKB = Math.round(file.size / 1024);
        const maxKB = Math.round(maxSizePerFile / 1024);
        const message = usingIntegratedAI
          ? `${file.name} is too large (${sizeInKB}KB). Due to AI processing limits, each file must be under ${maxKB}KB. Try exporting a shorter date range from your bank.`
          : `${file.name} is too large (${sizeInKB}KB). Please limit each file to ${maxKB}KB.`;
        setError(message);
        return;
      }

      newFilesTotalSize += file.size;
    }

    if (
      usingIntegratedAI &&
      currentTotalSize + newFilesTotalSize > maxTotalSize
    ) {
      const totalKB = Math.round((currentTotalSize + newFilesTotalSize) / 1024);
      const maxKB = Math.round(maxTotalSize / 1024);
      setError(
        `Total file size would be ${totalKB}KB. Due to AI token limits, the combined size of all files must be under ${maxKB}KB. Try using shorter date ranges or fewer accounts.`,
      );
      return;
    }

    for (const file of fileArray) {
      if (append && fileNames.includes(file.name)) {
        setError(`${file.name} has already been uploaded`);
        return;
      }

      validFiles.push(file);
    }

    try {
      for (const file of validFiles) {
        const content = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target?.result as string);
          reader.onerror = reject;
          reader.readAsText(file);
        });

        const invalidReason = !content
          ? 'appears to be empty'
          : describeInvalidFile(content);
        if (invalidReason) {
          setError(`${file.name} ${invalidReason}`);
          return;
        }

        // Parse and normalize the file content. The parser explains what it
        // could not find but does not know the file name, so name it here:
        // with several files loaded, the reason alone does not say which one.
        const parseResult = await IntelligentTransactionParser.parse(content);
        if (!parseResult.success || !parseResult.transactions) {
          setError(
            parseResult.error
              ? `${file.name}: ${parseResult.error}`
              : `${file.name} could not be read. Please check the file format.`,
          );
          return;
        }

        // Convert to normalized CSV format for consistent AI processing
        const normalizedContent = toNormalizedCSV(parseResult.transactions);
        // Store both normalized content and parsed transactions (with original hashes)
        fileContentArray.push({
          normalizedContent,
          transactions: parseResult.transactions.map((tx) => ({
            date: tx.date,
            description: tx.description,
            amount: tx.amount,
            balance: tx.balance,
            hash: tx.hash,
            index: tx.index,
          })),
        });
      }

      const newFileContentsMap: { [fileName: string]: string } = {};
      const newFileSizesMap: { [fileName: string]: number } = {};
      const newParsedTransactionsMap: {
        [fileName: string]: ParsedTransactionData[];
      } = {};

      for (let index = 0; index < validFiles.length; index++) {
        const file = validFiles[index];
        newFileContentsMap[file.name] =
          fileContentArray[index].normalizedContent;
        newFileSizesMap[file.name] = file.size;
        // Cache the parsed transactions with their original hashes
        newParsedTransactionsMap[file.name] =
          fileContentArray[index].transactions;
      }

      const newFileNamesList = validFiles.map((f) => f.name);
      const combinedFileNames = append
        ? [...fileNames, ...newFileNamesList]
        : newFileNamesList;
      const combinedFileContents = append
        ? { ...fileContents, ...newFileContentsMap }
        : newFileContentsMap;
      const combinedFileSizes = append
        ? { ...fileSizes, ...newFileSizesMap }
        : newFileSizesMap;
      const combinedParsedTransactions = append
        ? { ...parsedTransactionsByFile, ...newParsedTransactionsMap }
        : newParsedTransactionsMap;
      const combinedContent = Object.values(combinedFileContents).join('\n');

      setTransactionText(combinedContent);
      setFileNames(combinedFileNames);
      setFileContents(combinedFileContents);
      setFileSizes(combinedFileSizes);
      setParsedTransactionsByFile(combinedParsedTransactions);

      const updatedAccountNames = append ? { ...accountNames } : {};
      const startIndex = append ? fileNames.length : 0;

      newFileNamesList.forEach((fileName, index) => {
        if (mode === 'planner' && budgetAccounts && budgetAccounts.length > 0) {
          updatedAccountNames[fileName] = budgetAccounts[0].id;
        } else {
          updatedAccountNames[fileName] = `Account ${startIndex + index + 1}`;
        }
      });
      setAccountNames(updatedAccountNames);
      setError('');
    } catch {
      setError('Failed to read one or more files. Please try again.');
    }
  };

  const handleRemoveFile = (fileNameToRemove: string) => {
    const updatedFileNames = fileNames.filter(
      (name) => name !== fileNameToRemove,
    );
    setFileNames(updatedFileNames);

    const updatedAccountNames = { ...accountNames };
    delete updatedAccountNames[fileNameToRemove];
    setAccountNames(updatedAccountNames);

    const updatedFileContents = { ...fileContents };
    delete updatedFileContents[fileNameToRemove];
    setFileContents(updatedFileContents);

    const updatedFileSizes = { ...fileSizes };
    delete updatedFileSizes[fileNameToRemove];
    setFileSizes(updatedFileSizes);

    const updatedParsedTransactions = { ...parsedTransactionsByFile };
    delete updatedParsedTransactions[fileNameToRemove];
    setParsedTransactionsByFile(updatedParsedTransactions);

    const combinedContent = Object.values(updatedFileContents).join('\n');
    setTransactionText(combinedContent);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  /**
   * Drag-and-drop entry point. It takes the same mode and account list as
   * `handleFileSelect`, because a dropped file has to be assigned an account
   * the same way a picked one is: without the mode, a file dropped into
   * Match Transactions was pre-filled with the literal name "Account 1"
   * where an account id belongs, leaving the account picker blank and the
   * run matching nothing.
   */
  const handleDrop = (
    e: React.DragEvent,
    mode: 'budget' | 'accounts' | 'planner' = 'budget',
    budgetAccounts?: any[],
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const shouldAppend = fileNames.length > 0;
      handleFileSelect(files, shouldAppend, mode, budgetAccounts);
    }
  };

  const reset = () => {
    setTransactionText('');
    setFileNames([]);
    setAccountNames({});
    setFileContents({});
    setFileSizes({});
    setParsedTransactionsByFile({});
    setIsDragging(false);
    setError('');
  };

  return {
    transactionText,
    setTransactionText,
    fileNames,
    setFileNames,
    accountNames,
    setAccountNames,
    fileContents,
    setFileContents,
    fileSizes,
    setFileSizes,
    parsedTransactionsByFile,
    setParsedTransactionsByFile,
    isDragging,
    error,
    setError,
    handleFileSelect,
    handleRemoveFile,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    reset,
  };
}
