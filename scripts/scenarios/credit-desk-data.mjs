// The B2B credit desk: an illustrative consumer-goods distributor and its queue of orders on credit
// hold. Buyers are real US public companies; their financials come from SEC EDGAR (sec.mjs). Order
// amounts, terms and the distributor are illustrative.
export const BUYERS = [
  { ticker: "COST", name: "Costco Wholesale" },
  { ticker: "TGT", name: "Target" },
  { ticker: "CASY", name: "Casey's General Stores" },
  { ticker: "SFM", name: "Sprouts Farmers Market" },
  { ticker: "OLLI", name: "Ollie's Bargain Outlet" },
  { ticker: "FIVE", name: "Five Below" },
  { ticker: "DG", name: "Dollar General" },
  { ticker: "KR", name: "Kroger" },
  { ticker: "GO", name: "Grocery Outlet" },
  { ticker: "W", name: "Wayfair" },
  { ticker: "WOOF", name: "Petco Health and Wellness" },
  { ticker: "HAIN", name: "Hain Celestial Group" },
  { ticker: "BBWI", name: "Bath & Body Works" },
  { ticker: "QVCCQ", cik: 1254699, name: "QVC Group" },
  { ticker: "MTEX", name: "Mannatech" },
  { ticker: "BGS", name: "B&G Foods" },
];
export const nameOf = (ticker) => BUYERS.find((b) => b.ticker === ticker)?.name ?? ticker;

// The distributor's queue: one order per buyer, on credit hold until the desk decides. Illustrative.
export const DESK = {
  distributor: "a consumer-goods distributor",
  review_date: "2026-12-01",
  terms: "Net 45",
  max_line_usd: 500_000, // the most the distributor extends to one customer
  no_touch_authority_usd: 250_000, // above this, a person signs off whatever the analysis says
};
export const ORDERS = [
  { id: "SO-4101", ticker: "COST", amount: 180_000, items: "household paper goods, 40 pallets" },
  { id: "SO-4102", ticker: "TGT", amount: 220_000, items: "seasonal home goods, 52 pallets" },
  { id: "SO-4103", ticker: "CASY", amount: 95_000, items: "packaged snacks and beverages, 30 pallets" },
  { id: "SO-4104", ticker: "SFM", amount: 140_000, items: "natural pantry goods, 36 pallets" },
  { id: "SO-4105", ticker: "OLLI", amount: 60_000, items: "closeout housewares, 22 pallets" },
  { id: "SO-4106", ticker: "FIVE", amount: 75_000, items: "party and craft supplies, 25 pallets" },
  { id: "SO-4107", ticker: "DG", amount: 310_000, items: "cleaning and paper goods, 70 pallets" },
  { id: "SO-4108", ticker: "KR", amount: 260_000, items: "private-label pantry goods, 64 pallets" },
  { id: "SO-4109", ticker: "GO", amount: 120_000, items: "opportunistic grocery buys, 34 pallets" },
  { id: "SO-4110", ticker: "W", amount: 150_000, items: "small furniture and decor, 18 pallets" },
  { id: "SO-4111", ticker: "WOOF", amount: 85_000, items: "pet food and supplies, 26 pallets" },
  { id: "SO-4112", ticker: "HAIN", amount: 90_000, items: "co-packed snack inputs, 24 pallets" },
  { id: "SO-4113", ticker: "BBWI", amount: 110_000, items: "gift packaging and fill, 28 pallets" },
  { id: "SO-4114", ticker: "QVCCQ", amount: 70_000, items: "kitchen gadgets for broadcast, 16 pallets" },
  { id: "SO-4115", ticker: "MTEX", amount: 25_000, items: "supplement bottles and closures, 9 pallets" },
  { id: "SO-4116", ticker: "BGS", amount: 130_000, items: "canned goods inputs, 38 pallets" },
];
