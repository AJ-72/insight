// Kerala state and national public holidays, built into the app so the CEO can add a whole year in one step.
// Source for each year is given in `source`. Add a new year here once the Government of Kerala publishes it
// (usually in October or November for the next year).
//
// national: true  -> one of the three national holidays (Republic Day, Independence Day, Gandhi Jayanthi).
// moon: true      -> the government notes that the date can change depending on the appearance of the moon.
// note            -> extra information shown to the CEO when reviewing the list.

export const PUBLIC_HOLIDAYS = {
  2026: {
    source: 'Government of Kerala, G.O.(P) No. 14/2025/GAD dated 31 October 2025 (public offices), as published',
    items: [
      { date: '2026-01-02', name: 'Mannam Jayanthi' },
      { date: '2026-01-26', name: 'Republic Day', national: true },
      { date: '2026-02-15', name: 'Maha Sivarathri' },
      { date: '2026-03-20', name: 'Id-ul-Fitr (Ramzan)', moon: true },
      { date: '2026-04-02', name: 'Maundy Thursday' },
      { date: '2026-04-03', name: 'Good Friday' },
      { date: '2026-04-05', name: 'Easter' },
      { date: '2026-04-14', name: 'Dr. B.R. Ambedkar Jayanthi' },
      { date: '2026-04-15', name: 'Vishu' },
      { date: '2026-05-01', name: 'May Day' },
      { date: '2026-05-27', name: "Id-ul-Ad'ha (Bakrid)", moon: true },
      { date: '2026-06-25', name: 'Muharram', moon: true },
      { date: '2026-08-12', name: 'Karkadaka Vavu' },
      { date: '2026-08-15', name: 'Independence Day', national: true },
      { date: '2026-08-25', name: 'First Onam / Milad-i-Sherif', moon: true },
      { date: '2026-08-26', name: 'Thiruvonam' },
      { date: '2026-08-27', name: 'Third Onam' },
      { date: '2026-08-28', name: 'Fourth Onam / Sree Narayana Guru Jayanthi / Ayyankali Jayanthi' },
      { date: '2026-09-04', name: 'Sreekrishna Jayanthi' },
      { date: '2026-09-21', name: 'Sree Narayana Guru Samadhi' },
      { date: '2026-10-02', name: 'Gandhi Jayanthi', national: true },
      { date: '2026-10-20', name: 'Mahanavami' },
      { date: '2026-10-21', name: 'Vijayadasami' },
      { date: '2026-11-08', name: 'Deepavali' },
      { date: '2026-12-25', name: 'Christmas' },
    ],
  },
  2027: {
    source: 'Kerala Gazette Extraordinary No. 2800 of 18 October 2026, G.O.(P) No. 22/2026/GAD dated 1 October 2026 (public offices)',
    items: [
      { date: '2027-01-02', name: 'Mannam Jayanthi' },
      { date: '2027-01-26', name: 'Republic Day', national: true },
      { date: '2027-03-06', name: 'Maha Sivarathri' },
      { date: '2027-03-10', name: 'Id-ul-Fitr (Ramzan)', moon: true },
      { date: '2027-03-25', name: 'Maundy Thursday' },
      { date: '2027-03-26', name: 'Good Friday' },
      { date: '2027-03-28', name: 'Easter', note: 'Falls on a Sunday' },
      { date: '2027-04-14', name: 'Dr. B.R. Ambedkar Jayanthi' },
      { date: '2027-04-15', name: 'Vishu' },
      { date: '2027-05-01', name: 'May Day' },
      { date: '2027-05-17', name: "Id-ul-Ad'ha (Bakrid)", moon: true },
      { date: '2027-06-15', name: 'Muharram', moon: true },
      { date: '2027-08-02', name: 'Karkadaka Vavu' },
      { date: '2027-08-14', name: 'Milad-i-Sherif', moon: true, note: 'Second Saturday: a closed holiday for government offices' },
      { date: '2027-08-15', name: 'Independence Day', national: true, note: 'Falls on a Sunday' },
      { date: '2027-08-24', name: 'Sreekrishna Jayanthi' },
      { date: '2027-08-28', name: 'Ayyankali Jayanthi' },
      { date: '2027-09-11', name: 'First Onam', note: 'Second Saturday: a closed holiday for government offices' },
      { date: '2027-09-12', name: 'Thiruvonam', note: 'Falls on a Sunday' },
      { date: '2027-09-13', name: 'Third Onam' },
      { date: '2027-09-14', name: 'Fourth Onam' },
      { date: '2027-09-15', name: 'Sree Narayana Guru Jayanthi' },
      { date: '2027-09-22', name: 'Sree Narayana Guru Samadhi' },
      { date: '2027-10-02', name: 'Gandhi Jayanthi', national: true },
      { date: '2027-10-09', name: 'Mahanavami', note: 'Second Saturday: a closed holiday for government offices' },
      { date: '2027-10-10', name: 'Vijayadasami', note: 'Falls on a Sunday' },
      { date: '2027-10-28', name: 'Deepavali' },
      { date: '2027-12-25', name: 'Christmas' },
    ],
  },
};

export const publicHolidayYears = () => Object.keys(PUBLIC_HOLIDAYS).map(Number).sort();
