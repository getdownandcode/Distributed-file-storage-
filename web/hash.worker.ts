import { scan } from "../shared/chunk";
self.onmessage = async ({ data }: { data: File }) => {
  try {
    self.postMessage(await scan(data.stream()));
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
