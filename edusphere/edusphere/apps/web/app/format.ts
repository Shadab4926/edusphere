// The signed-in institute's regional settings, set once when it loads.
let region = { country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata' };
export const setRegion = (r: Partial<typeof region>) => { region = { ...region, ...r }; };
export const currency = () => region.currency;
const locale = () => `en-${region.country}`;
export const money = (n: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: region.currency }).format(Number(n));
export const showDate = (s: string) => new Date(s).toLocaleDateString(locale(), { timeZone: s.length === 10 ? 'UTC' : region.timezone, day: 'numeric', month: 'short', year: 'numeric' });
export const showDateTime = (s: string) => new Date(s).toLocaleString(locale(), { timeZone: region.timezone, dateStyle: 'medium', timeStyle: 'short' });
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: region.timezone }).format(new Date());
