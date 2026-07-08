import { getCountries, getCountryCallingCode, getExampleNumber } from 'libphonenumber-js';
import examples from 'libphonenumber-js/mobile/examples';

const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });

const overrides = {
  IN: { length: 10, placeholder: '98765 43210' },
  US: { length: 10, placeholder: '(212) 555-1234' },
  CA: { length: 10, placeholder: '(416) 555-1234' },
  GB: { length: 10, placeholder: '20 7946 0958' },
  AU: { length: 9, placeholder: '412 345 678' },
  DE: { minLength: 10, maxLength: 11, placeholder: '30 12345678' },
  FR: { length: 9, placeholder: '1 23 45 67 89' },
  JP: { length: 10, placeholder: '90-1234-5678' },
  BR: { length: 11, placeholder: '11 91234-5678' },
  AE: { length: 9, placeholder: '50 123 4567' },
  OM: { length: 8, placeholder: '9212 3456' },
};

export const buildCountrySeedData = () =>
  getCountries()
    .map((iso2, index) => {
      const example = getExampleNumber(iso2, examples);
      const nationalNumber = example?.nationalNumber || '';
      const nationalFormat = example?.formatNational() || '';
      const override = overrides[iso2] || {};
      const maxLength = override.maxLength || override.length || nationalNumber.length || 15;
      const minLength = override.minLength || override.length || nationalNumber.length || Math.min(maxLength, 7);

      return {
        name: displayNames.of(iso2) || iso2,
        iso2,
        flagIso: iso2.toLowerCase(),
        callingCode: `+${getCountryCallingCode(iso2)}`,
        minLength,
        maxLength,
        placeholder: override.placeholder || nationalFormat || nationalNumber || '123456789',
        nationalFormat,
        isActive: iso2 === 'IN',
        sortOrder: iso2 === 'IN' ? -1 : index,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

export default buildCountrySeedData;
