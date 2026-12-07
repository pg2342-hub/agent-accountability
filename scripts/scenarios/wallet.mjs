// The testnet wallets for the agent checkout scenario. Base Sepolia only: every client here is pinned
// to chain 84532, and nothing in this folder can sign for another chain. Keys live in macOS Keychain
// (account pg2342-hub) and are never printed.
import { execFileSync } from "node:child_process";
import { createPublicClient, formatUnits, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

export const CHAIN = baseSepolia; // id 84532
export const NETWORK = "eip155:84532";
export const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"; // Circle's USDC on Base Sepolia
export const explorerTx = (hash) => `https://sepolia.basescan.org/tx/${hash}`;
if (CHAIN.id !== 84532) throw new Error("testnet only");

const secret = (s) => execFileSync("security", ["find-generic-password", "-a", "pg2342-hub", "-s", s, "-w"]).toString().trim();
export const payer = () => privateKeyToAccount(secret("BATON_TESTNET_PAYER_KEY"));
export const payeeAddress = () => privateKeyToAccount(secret("BATON_TESTNET_PAYEE_KEY")).address;
export const chain = createPublicClient({ chain: CHAIN, transport: http("https://sepolia.base.org") });

export async function usdcBalance(address) {
  const raw = await chain.readContract({
    address: USDC,
    abi: [{ name: "balanceOf", type: "function", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] }],
    functionName: "balanceOf",
    args: [address],
  });
  return formatUnits(raw, 6);
}

if (process.argv[1]?.endsWith("wallet.mjs")) {
  const a = payer().address;
  console.log(`payer ${a}: ${await usdcBalance(a)} USDC (Base Sepolia)`);
  console.log(`payee ${payeeAddress()}: ${await usdcBalance(payeeAddress())} USDC (Base Sepolia)`);
}
