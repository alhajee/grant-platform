import { z } from 'zod';
import { hasMoneyDecimals, maxUnitCost, moneyDecimalsMessage } from './money.ts';

// The fields of a Procurement price list item (migration 074, UBEC244), shared by the add/edit API and the template
// upload (UBEC278), so an uploaded row passes exactly the checks of an item added by hand.
const yearMessage = 'Enter the year as four digits, e.g. 2025';
export const procurementItemFields = {
  name: z.string().trim().min(1, 'Enter the item name').max(160, 'Keep the item name to 160 characters'),
  maker: z.string().trim().max(120, 'Keep the maker to 120 characters').default(''),
  modelYear: z.number().int(yearMessage).min(1950, yearMessage).max(2100, yearMessage).nullable().default(null),
  // UBEC244: the client's list (Item, Maker, Year, Description, Amount); Maker and Year are optional.
  description: z.string().trim().min(1, 'Enter the description').max(1000, 'Keep the description to 1,000 characters'),
  // UBEC238: up to four decimals (₦1,250.0202), kept exactly (NUMERIC(17, 4), migration 093).
  unitPrice: z.number().positive('Enter an amount above ₦0').max(maxUnitCost, 'Enter an amount below ₦100 billion').refine(hasMoneyDecimals, moneyDecimalsMessage),
};
export const procurementItemSchema = z.object(procurementItemFields).strict();
export type ProcurementItemInput = z.infer<typeof procurementItemSchema>;
