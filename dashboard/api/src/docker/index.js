import { createRealDocker } from "./real.js";
import { createMockDocker } from "./mock.js";

export function createDocker(cfg) {
  if (cfg.dockerHost) {
    if (cfg.dockerHost.startsWith("unix:") || cfg.dockerHost.includes("docker.sock")) {
      throw new Error("Refusing to use the raw Docker socket. Point DOCKER_HOST at docker-socket-proxy.");
    }
    return createRealDocker(cfg.dockerHost);
  }
  return createMockDocker({ delayMs: cfg.env === "test" ? 0 : 650 });
}

// Container naming and labels shared by the deploy engine and the app routes.
export const LABEL_APP = "royalman.app";
export const LABEL_ROLE = "royalman.role"; // web | worker
export const LABEL_SHA = "royalman.sha";
export const webAlias = (appId) => `${appId}-web`;
