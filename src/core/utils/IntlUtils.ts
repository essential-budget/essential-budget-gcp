export const getSupportedCurrencies = (): { code: string; label: string }[] => {
  const regionFormat = new Intl.DisplayNames(['en'], { type: 'currency' });
  const allCurrencies = Intl.supportedValuesOf('currency');

  return allCurrencies
    .map((code) => ({
      code,
      label: regionFormat.of(code) ?? code,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
};
