export { fail } from "./authz";

export function assertFound<T>(value: T | null | undefined, resource: string): T {
  if (value == null) {
    const error = new Error(`${resource} not found`);
    error.name = "NOT_FOUND";
    throw error;
  }
  return value;
}
