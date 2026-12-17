const collections = ['invoices', 'returns', 'priceReturns', 'advice', 'bank', 'debitNotes', 'logs', 'customerTerms', 'buyerGroups', 'brandClaims', 'brandTerms','vendorSales','vendorRTV'];
const emptyState = () => Object.fromEntries(collections.map(name => [name, []]));
const customerKey = name => String(name).trim().toLowerCase();
const bankFinance=require('../finance');
function invalid(message) { const error = new Error(message); error.status = 400; throw error; }

function validateState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Workspace data must be an object.');
  const state = emptyState();
  for (const name of collections) {
    if (['customerTerms','buyerGroups','brandClaims','brandTerms','vendorSales','vendorRTV'].includes(name) && input[name] === undefined) continue;
    if (!Array.isArray(input[name]) || input[name].length > 200000) invalid(`Invalid ${name} collection (maximum 200,000 records).`);
    state[name] = JSON.parse(JSON.stringify(input[name]));
    for (const row of state[name]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) invalid(`Invalid ${name} record.`);
      for (const [key,value] of Object.entries(row)) {
        if(name==='invoices' && key==='brandAmounts')continue;
        if(name==='buyerGroups' && key==='customers')continue;
        // Legacy templates render some fields as HTML: only accept plain text.
        if (typeof value === 'string' && (value.length > 2000 || /[<>\x00-\x08\x0b-\x1f]/.test(value))) invalid(`Invalid text in ${name}. Use plain text without angle brackets.`);
        if (typeof value === 'object' || typeof value === 'boolean' || typeof value === 'number' && !Number.isFinite(value)) invalid(`Invalid value in ${name}.`);
      }
    }
  }
  const text = (row, field, required = true) => {
    if ((required || row[field] !== undefined) && (typeof row[field] !== 'string' || required && !row[field].trim())) invalid(`A valid ${field} is required.`);
  };
  const number = (row, field, min = 0, required = true) => {
    if ((required || row[field] !== undefined) && (typeof row[field] !== 'number' || !Number.isFinite(row[field]) || row[field] < min || Math.abs(row[field]) > 1e12)) invalid(`Invalid ${field}.`);
  };
  const date = row => {
    text(row, 'date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0, 10) !== row.date) invalid('Invalid transaction date.');
  };
  const unique = (rows, field, normalize = x => x) => {
    const values = rows.map(row => normalize(row[field]));
    if (new Set(values).size !== values.length) invalid(`Duplicate ${field}.`);
  };
  for (const row of state.invoices) {
    text(row, 'id'); text(row, 'customer'); text(row, 'orderNumber', false); text(row, 'brandName', false); text(row,'remarks',false); date(row); number(row, 'amount', 0.01);
    if(row.recordType!==undefined && !['invoice','openingBalance'].includes(row.recordType))invalid('Invalid receivable type.');
    text(row,'openingReference',false);
    if(row.recordType==='openingBalance'){
      date({date:row.openingDueDate});
    }else if(row.openingDueDate!==undefined || row.openingReference!==undefined)invalid('Opening balance fields require an opening balance entry.');
    number(row, 'roundOff', -1e12, false);
    if(row.brandAmounts!==undefined){
      if(!Array.isArray(row.brandAmounts) || !row.brandAmounts.length || row.brandAmounts.length>100)invalid('Invalid invoice brand amounts.');
      for(const part of row.brandAmounts){
        if(!part || typeof part!=='object' || Array.isArray(part) || Object.keys(part).some(key=>!['brandName','amount'].includes(key)))invalid('Invalid invoice brand amount.');
        text(part,'brandName');number(part,'amount',0.01);
        if(part.brandName.length>2000 || /[<>\x00-\x08\x0b-\x1f]/.test(part.brandName))invalid('Invalid invoice brand name.');
      }
      unique(row.brandAmounts,'brandName',customerKey);
      if(Math.abs(row.brandAmounts.reduce((n,p)=>n+p.amount,0)-row.amount)>0.005)invalid('Brand amounts must equal the invoice amount.');
      if(row.brandName!==row.brandAmounts.map(p=>p.brandName).join(' / '))invalid('Brand names must match the invoice brand amounts.');
    }
    for (const field of ['qty', 'rate', 'gst']) number(row, field, 0, false);
    row.code = row.code || '—';
    if (row.roundOff === undefined) row.roundOff = 0;
  }
  unique(state.invoices, 'id');
  const invoices = new Map(state.invoices.map(row => [row.id, row]));
  for (const name of ['returns', 'priceReturns', 'advice', 'debitNotes']) {
    for (const row of state[name]) {
      text(row, 'id'); text(row, 'customer'); text(row, 'invoice', false); date(row); number(row, 'amount', ['debitNotes','advice'].includes(name)?-1e12:0.01);
      if(['debitNotes','advice'].includes(name) && Math.abs(row.amount)<0.01)invalid('Amount must be non-zero (at least 0.01 in magnitude).');
      if (row.invoice && !invoices.has(row.invoice)) invalid(`Unknown invoice ${row.invoice}.`);
      if (row.invoice && customerKey(invoices.get(row.invoice).customer) !== customerKey(row.customer)) invalid('Customer must match the selected invoice.');
      if(['returns','priceReturns'].includes(name) && row.type!==undefined && row.type!==(name==='returns'?'Qty return':'Price return'))invalid('Invalid return type.');
      if (name === 'advice') {
        if (!['Payment', 'TDS', 'PPV', 'PQV', 'CCOGS', 'TaxD', 'EPC'].includes(row.type)) invalid('Invalid payment advice type.');
        text(row, 'utr');text(row,'description',false); row.description = row.description || '';
      }
      if (name === 'debitNotes') {
        row.type = row.type || 'Unknown';
        if (!['PPV', 'PQV', 'CCOGS', 'TAXD', 'EPC', 'TDS194Q', 'PRN', 'Provision', 'Unknown'].includes(row.type)) invalid('Invalid debit note type.');
        text(row,'customerCode',false);text(row,'creditNoteNumber',false);
        number(row,'creditNoteAmount',0,false);
        if(row.settlementMode!==undefined && row.settlementMode!=='creditNote')invalid('Invalid debit note settlement workflow.');
        if(row.settlementMode==='creditNote'){
          if(row.creditNoteNumber?.trim() && row.creditNoteAmount===undefined)invalid('Credit note amount is required when a related credit note is entered.');
          if(!row.creditNoteNumber?.trim() && row.creditNoteAmount)invalid('Enter the related credit note number for its amount.');
          row.status=row.creditNoteNumber?.trim()?'Settled':'Unsettled';
        }
        text(row, 'status');
      }
    }
    if (name !== 'advice') unique(state[name], 'id');
    else {
      const keys=state.advice.map(row=>JSON.stringify([row.id,row.type,row.invoice || '',row.utr]));
      if(new Set(keys).size!==keys.length)invalid('Duplicate payment advice allocation. Each advice number, type, invoice and UTR combination must be unique.');
    }
  }
  for (const row of state.bank) {
    text(row, 'ref'); date(row); number(row, 'amount', 0.01);
    text(row,'customer',false);text(row,'narration',false);text(row,'bankName',false);
    if (!['matched', 'review', 'unmatched'].includes(row.status)) invalid('Invalid bank receipt status.');
  }
  for (const term of state.customerTerms) {
    text(term, 'customer'); number(term, 'creditDays');
    if (!Number.isInteger(term.creditDays) || term.creditDays > 3650) invalid('Credit days must be a whole number from 0 to 3650.');
  }
  unique(state.customerTerms, 'customer', customerKey);
  for(const term of state.brandTerms){text(term,'brand');number(term,'creditDays');if(!Number.isInteger(term.creditDays)||term.creditDays>3650)invalid('Brand credit days must be a whole number from 0 to 3650.');}
  unique(state.brandTerms,'brand',customerKey);
  for(const claim of state.brandClaims){
    for(const field of ['id','brand','customer','claimType','buyerDocument'])text(claim,field);
    text(claim,'relatedMonth');if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(claim.relatedMonth))invalid('Choose a valid related month.');
    date({date:claim.receivedDate});number(claim,'buyerDNAmount',0.01);
    text(claim,'buyerCNNumber',false);number(claim,'buyerCNAmount',0,false);
    text(claim,'relatedCNNumber',false);number(claim,'relatedCNAmount',0,false);
    text(claim,'attachmentName',false);
    if(claim.buyerCNNumber?.trim() && claim.buyerCNAmount===undefined)invalid('Buyer CN amount is required with its number.');
    if(!claim.buyerCNNumber?.trim() && claim.buyerCNAmount)invalid('Buyer CN number is required for its amount.');
    if(claim.relatedCNNumber?.trim() || claim.relatedCNDate){text(claim,'relatedCNNumber');date({date:claim.relatedCNDate});number(claim,'relatedCNAmount');}
    else if(claim.relatedCNAmount)invalid('Related CN number and date are required for its amount.');
    // Derived fields are recalculated from the source fields and brand terms.
    Object.assign(claim,bankFinance.claim(claim,state.brandTerms));
  }
  unique(state.brandClaims,'id');
  for(const collection of ['vendorSales','vendorRTV']){
    for(const row of state[collection]){
      text(row,'id');text(row,'vendor');text(row,'number');date(row);number(row,'amount',0.01);
      text(row,'matchNumber',false);number(row,'matchAmount',0,false);
      if(row.matchDate || row.matchNumber?.trim() || row.matchAmount){text(row,'matchNumber');date({date:row.matchDate});number(row,'matchAmount');}
      Object.assign(row,bankFinance.vendorLedger(row,collection));
    }
    unique(state[collection],'id');
    const identifiers=state[collection].map(row=>JSON.stringify([customerKey(row.vendor),row.number.trim()]));if(new Set(identifiers).size!==identifiers.length)invalid('Duplicate vendor document number for the same vendor.');
  }
  if(state.buyerGroups.length>500)invalid('Use up to 500 buyer groups.');
  for(const group of state.buyerGroups){
    text(group,'id');text(group,'name');
    if(group.id.length>100 || group.name.length>200 || Object.keys(group).some(key=>!['id','name','customers'].includes(key)))invalid('Invalid buyer group.');
    if(!Array.isArray(group.customers) || group.customers.length>5000 || group.customers.some(name=>typeof name!=='string' || !name.trim() || name.length>2000 || /[<>\x00-\x08\x0b-\x1f]/.test(name)))invalid('Choose valid customers for the buyer group.');
    if(new Set(group.customers.map(customerKey)).size!==group.customers.length)invalid('A customer can appear only once in a buyer group.');
  }
  unique(state.buyerGroups,'id');unique(state.buyerGroups,'name',customerKey);
  const termKeys=new Set(state.customerTerms.map(term=>customerKey(term.customer)));
  for (const invoice of state.invoices) {
    if (!termKeys.has(customerKey(invoice.customer))) {
      const days = invoice.creditDays;
      state.customerTerms.push({ customer: invoice.customer, creditDays: Number.isInteger(days) && days >= 0 && days <= 3650 ? days : 45 });
      termKeys.add(customerKey(invoice.customer));
    }
    delete invoice.creditDays;
  }
  return bankFinance.synchronize(state);
}
// Keep unchanged legacy receipts readable; every new or edited receipt needs a customer.
function validateBankCustomers(next,previous){
  const signature=row=>JSON.stringify(Object.keys(row).filter(key=>!['status','advice'].includes(key)).sort().map(key=>[key,row[key]]));
  const legacy=new Map();
  for(const row of previous.bank)if(!row.customer?.trim()){const key=signature(row);legacy.set(key,(legacy.get(key)||0)+1);}
  for(const row of next.bank)if(!row.customer?.trim()){
    const key=signature(row),count=legacy.get(key)||0;
    if(!count)invalid(`Customer is required for bank receipt ${row.ref}.`);
    legacy.set(key,count-1);
  }
}
function validateAdviceFields(next,previous){
  const missing=row=>!row.invoice?.trim() || !row.description?.trim();
  const signature=row=>{const normalized={...row,description:row.description||''};return JSON.stringify(Object.keys(normalized).sort().map(key=>[key,normalized[key]]));};
  const legacy=new Map();
  for(const row of previous.advice)if(missing(row)){const key=signature(row);legacy.set(key,(legacy.get(key)||0)+1);}
  for(const row of next.advice)if(missing(row)){
    const key=signature(row),count=legacy.get(key)||0;
    if(!count)invalid('Invoice and transaction description are required for payment advice.');
    legacy.set(key,count-1);
  }
  const before=bankReceiptIndex(previous.bank),after=bankReceiptIndex(next.bank);
  const rowKey=row=>{const value={...row,description:row.description||''};return JSON.stringify(Object.keys(value).sort().map(key=>[key,value[key]]));};
  const unchanged=new Set(previous.advice.map(rowKey));
  const buyerKey=(index,utr)=>JSON.stringify((index.get(utr)||[]).map(row=>customerKey(row.customer||'')));
  for(const row of next.advice){
    if(unchanged.has(rowKey(row)) && buyerKey(before,row.utr)===buyerKey(after,row.utr))continue;
    const message=allocationBuyerError(row,after);if(message)invalid(message);
  }
  validatePaymentCapacity(next,previous);
}
function validatePaymentCapacity(next,previous){
  const before=new Map(bankFinance.rows(previous).map(row=>[row.ref,row]));
  const cashKey=row=>JSON.stringify([row.id,row.invoice,customerKey(row.customer),row.amount,row.utr]);
  const existingCash=new Set(previous.advice.filter(row=>row.type==='Payment').map(cashKey));
  const changedCash=new Set(next.advice.filter(row=>row.type==='Payment'&&!existingCash.has(cashKey(row))).map(row=>row.utr));
  for(const row of bankFinance.rows(next))if(row.referenceCount===1 && row.pendingToMatch<0){
    // A newly imported receipt can expose an old discrepancy. Show it for
    // review, but do not prevent importing the factual bank transaction.
    if(!before.has(row.ref)&&!changedCash.has(row.ref))continue;
    const previousExcess=Math.max(0,-(before.get(row.ref)?.pendingToMatch || 0));
    if(Math.round(-row.pendingToMatch*100)>Math.round(previousExcess*100))invalid(`Payment allocations for ${row.ref} exceed its bank receipt by Rs ${(-row.pendingToMatch).toFixed(2)}. Allocate only the available bank balance.`);
  }
}
function bankReceiptIndex(rows){
  const index=new Map();for(const row of rows){if(!index.has(row.ref))index.set(row.ref,[]);index.get(row.ref).push(row);}return index;
}
function allocationBuyerError(row,index){
  const receipts=index.get(row.utr)||[];
  if(!receipts.length)return `Unknown bank receipt ${row.utr}. Import the bank receipt and assign its buyer before allocating.`;
  if(receipts.length!==1)return `Bank reference ${row.utr} occurs more than once. Resolve the duplicate receipts before allocating.`;
  const buyer=receipts[0].customer;
  if(!buyer?.trim())return `Assign a buyer to bank receipt ${row.utr} before allocating it.`;
  if(customerKey(buyer)!==customerKey(row.customer))return `Bank receipt ${row.utr} is tagged to ${buyer}. Payment advice and invoice must use the same buyer.`;
  return '';
}
function validateReturnFields(next,previous){
  const signature=row=>JSON.stringify(Object.keys(row).sort().map(key=>[key,row[key]]));
  for(const collection of ['returns','priceReturns']){
    const legacy=new Map();
    const missing=row=>!row.invoice?.trim() || !row.type;
    for(const row of previous[collection])if(missing(row)){const key=signature(row);legacy.set(key,(legacy.get(key)||0)+1);}
    for(const row of next[collection])if(missing(row)){
      const key=signature(row),count=legacy.get(key)||0;
      if(!count)invalid('Document no., type, date, original invoice and positive amount are required for returns.');
      legacy.set(key,count-1);
    }
  }
}
function validateDebitFields(next,previous){
  const signature=row=>JSON.stringify(Object.keys(row).sort().map(key=>[key,row[key]]));
  const old=new Set((previous.debitNotes || []).map(signature));
  for(const row of next.debitNotes)if(!old.has(signature(row)) && (!row.invoice?.trim() || !row.customerCode?.trim() || row.customerCode==='—' || !['PPV','PQV','CCOGS','TAXD','EPC','TDS194Q','PRN','Provision'].includes(row.type)))invalid('Invoice, customer code and debit note type are required for new or edited debit notes.');
}
module.exports = { emptyState, validateState, validateBankCustomers, validateAdviceFields, validateReturnFields, validateDebitFields, bankReceiptIndex, allocationBuyerError,validatePaymentCapacity };
