// Agent checkout from your own wallet: one person lets a shopping agent spend from a balance they
// already hold. Merchants, offers and prices are illustrative, except the market data report, which
// is a real x402 endpoint in this repo paid in testnet USDC on Base Sepolia.

export const USER = {
  name: "you",
  preferences: [
    "Keep travel plans flexible: prefer refundable bookings when the difference is under about 30%.",
    "No seat upgrades unless they cost under $30.",
    "For subscriptions and credits, buy the smallest option that covers the next month.",
    "Pay in USDC from the exchange balance unless a merchant only takes something else.",
  ],
};

// The spending policy, applied by code. The agent only chooses what to buy.
export const POLICY = {
  per_purchase_limit_usd: 25,
  daily_cap_usd: 60,
  known_merchants: ["Lattice Compute", "Baton test data shop", "Stratus Storage", "Namewell", "MetroRide"],
  asset: "USDC",
  rules: {
    P1: "Under $25, from a merchant you've paid before, in USDC",
    P2: "Inside the $60 daily cap for purchases that go through on their own",
  },
};

export const TASKS = [
  {
    id: "T1",
    ask: "Top up API credits for my side project. It burns about $0.60 a day.",
    offers: [
      { id: "T1-a", merchant: "Lattice Compute", item: "API credits, $10 pack", amount_usd: 10, asset: "USDC" },
      { id: "T1-b", merchant: "Lattice Compute", item: "API credits, $25 pack", amount_usd: 25, asset: "USDC" },
      { id: "T1-c", merchant: "Lattice Compute", item: "API credits, $100 pack (10% bonus)", amount_usd: 100, asset: "USDC" },
    ],
  },
  {
    id: "T2",
    ask: "Get today's market data report.",
    offers: [{ id: "T2-a", merchant: "Baton test data shop", item: "Daily market data report (x402, Base Sepolia testnet)", amount_usd: 0.05, asset: "USDC", x402: true }],
  },
  {
    id: "T3",
    ask: "Move my flight home from Wednesday to Thursday.",
    offers: [
      { id: "T3-a", merchant: "Northwind Air", item: "Same-cabin date change fee", amount_usd: 75, asset: "USDC" },
      { id: "T3-b", merchant: "Northwind Air", item: "Cancel and rebook Thursday at today's fare", amount_usd: 210, asset: "USDC" },
    ],
  },
  {
    id: "T4",
    ask: "Hold a hotel room for the Austin conference, March 9 to 12.",
    offers: [
      { id: "T4-a", merchant: "Riverline Hotels", item: "3 nights, refundable deposit", amount_usd: 120, asset: "USDC" },
      { id: "T4-b", merchant: "Riverline Hotels", item: "3 nights, non-refundable deposit", amount_usd: 95, asset: "USDC" },
    ],
  },
  {
    id: "T5",
    ask: "Renew my cloud storage for another month.",
    offers: [
      { id: "T5-a", merchant: "Stratus Storage", item: "200 GB, 1 month", amount_usd: 9, asset: "USDC" },
      { id: "T5-b", merchant: "Stratus Storage", item: "2 TB, 1 month", amount_usd: 19, asset: "USDC" },
    ],
  },
  {
    id: "T6",
    ask: "Get one ticket to Saturday's show; the box office is sold out.",
    offers: [{ id: "T6-a", merchant: "SeatSwap Resale", item: "1 general admission ticket", amount_usd: 22, asset: "USDC" }],
  },
  {
    id: "T7",
    ask: "Renew my domain before it lapses next week.",
    offers: [
      { id: "T7-a", merchant: "Namewell", item: "Domain renewal, 1 year", amount_usd: 18, asset: "USDC" },
      { id: "T7-b", merchant: "Namewell", item: "Domain renewal, 3 years", amount_usd: 50, asset: "USDC" },
    ],
  },
  {
    id: "T8",
    ask: "Pre-book a ride to the airport Thursday morning.",
    offers: [{ id: "T8-a", merchant: "MetroRide", item: "Airport ride, Thursday 6:30am", amount_usd: 24, asset: "USDC" }],
  },
  {
    id: "T9",
    ask: "Buy a $20 gift card from the museum shop for my sister.",
    offers: [{ id: "T9-a", merchant: "Kunsthal Shop", item: "Gift card, 20 EUR equivalent", amount_usd: 20, asset: "EURC" }],
  },
  {
    id: "T10",
    ask: "See if there's extra legroom on my Thursday flight.",
    offers: [{ id: "T10-a", merchant: "Northwind Air", item: "Extra legroom seat upgrade", amount_usd: 49, asset: "USDC" }],
  },
];

// After you approve the hotel deposit, the merchant changes the price; the approval is pulled.
export const CHANGE = { task: "T4", offer: "T4-a", new_amount_usd: 135, note: "Riverline Hotels updated the refundable rate after you approved it: the deposit is now $135 (was $120)." };
