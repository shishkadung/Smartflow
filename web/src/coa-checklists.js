// Starting points for a Disbursement Voucher attachment checklist. They are drafts for an office head to
// review and edit, not an official checklist: agencies may add their own requirements.
//
// The templates whose id starts with "accountant-" are the papers the Municipal Accountant listed in the
// follow-up questionnaire (17 November 2026); the office says it follows COA Circular No. 2012-001.
// The templates whose id starts with "coa-2012-" follow Circular 2012-001 itself (14 June 2012), which Circular
// 2024-004 (14 March 2024) reinstated after suspending 2023-004. The lines were read in COA's own PDF and in a
// clean Word copy on 17 November 2026. A line is required only when the circular lists the paper for every
// payment of that kind; a paper that depends on the project or the mode of procurement is optional, so that its
// absence does not mark a folder incomplete. The Accountant has not yet confirmed these two lists.
export const COA_SOURCE = 'COA Circular 2012-001, section 9, the basis the Municipal Accountant confirmed for this office on 17 November 2026'

const INFRASTRUCTURE = [
  { name: 'Letter request', required: true },
  { name: 'Statement of Work Accomplished', required: true },
  { name: 'Inspection report', required: true },
  { name: 'Completion report', required: true },
  { name: 'Statement of Time Elapsed', required: true },
  { name: 'Affidavit for the payment of labor and materials', required: true },
  { name: 'Monthly Certification of Payment', required: true },
  { name: 'Tax clearance', required: true },
  { name: 'Tarpaulin (project signboard)', required: true },
  { name: 'Pictures before, during and after', required: true },
  { name: 'Surety bond', required: true },
]

export const COA_DV_TEMPLATES = [
  {
    id: 'accountant-minimum',
    label: "Accountant's minimum papers",
    clause: 'Municipal Accountant, client discovery interview; confirmed for Goods, 17 November 2026',
    items: [
      { name: 'Purchase Request (PR)', required: true },
      { name: 'Request for Quotation (RFQ)', required: true },
      { name: 'BAC Resolution', required: true },
      { name: 'Purchase Order (PO)', required: true },
      { name: 'Acceptance and Inspection Report', required: true },
    ],
  },
  {
    id: 'accountant-services',
    label: 'Services and consulting',
    clause: 'Municipal Accountant, questionnaire answer 2b, 17 November 2026',
    items: [
      { name: 'BAC Resolution', required: true },
      { name: 'Contract', required: true },
      { name: 'Inspection report', required: true },
      { name: 'Completion report', required: true },
      { name: 'Pictures', required: true },
    ],
  },
  {
    id: 'accountant-infrastructure',
    label: 'Infrastructure and repairs',
    clause: 'Municipal Accountant, questionnaire answer 2c, 17 November 2026',
    items: INFRASTRUCTURE,
  },
  {
    id: 'accountant-others',
    label: 'Utilities, travel and others',
    clause: 'Municipal Accountant, questionnaire answer 2d, 17 November 2026',
    items: [
      { name: 'Statement of Account', required: true },
      { name: 'Travel Order', required: true },
      { name: 'Itinerary of Travel', required: true },
    ],
  },
  {
    id: 'coa-2012-goods',
    label: 'Goods and supplies',
    clause: 'COA Circular 2012-001, section 9.1.3 (supplies, materials and equipment) and the alternative-mode requirements',
    items: [
      { name: 'Request for purchase, duly approved', required: true },
      { name: 'Purchase Order, Letter Order or Contract, accepted by the supplier', required: true },
      { name: "Supplier's delivery invoice, signed and showing receipt", required: true },
      { name: 'Inspection and Acceptance Report', required: true },
      { name: 'Property Acknowledgment Receipt (equipment only)', required: false },
      { name: 'Warranty security (when the mode of procurement requires it)', required: false },
    ],
  },
  {
    id: 'coa-2012-final-payment',
    label: 'Infrastructure, final payment',
    clause: 'COA Circular 2012-001, section 9.1.1, final payment: the Accountant’s infrastructure papers plus the final-payment papers',
    items: [
      ...INFRASTRUCTURE,
      { name: 'As-built plans', required: true },
      { name: 'Clearance that sand and gravel fees were paid', required: false },
      { name: 'Turn-over documents for the project and its facilities', required: false },
    ],
  },
]
