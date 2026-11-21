const formatters = new Map<string, Intl.NumberFormat>();

function formatterFor(currency: string): Intl.NumberFormat {
  let formatter = formatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    formatters.set(currency, formatter);
  }
  return formatter;
}

export function formatMoney(amount: number, currency = 'USD'): string {
  return formatterFor(currency).format(amount);
}

export function formatPercent(rate: number, digits = 2): string {
  const value = rate * 100;
  const fixed = value.toFixed(digits);
  return `${fixed.replace(/\.?0+$/, '')}%`;
}

export function formatHours(hours: number): string {
  if (Number.isInteger(hours)) return `${hours}`;
  return hours.toFixed(1);
}
