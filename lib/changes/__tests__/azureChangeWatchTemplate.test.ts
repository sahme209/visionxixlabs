import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const template = JSON.parse(readFileSync("public/azure/v19-change-watch.json", "utf8"));
const [topic, sub] = template.resources;

describe("Azure change watch ARM template", () => {
  it("watches the whole subscription through its system topic", () => {
    expect(topic.type).toBe("Microsoft.EventGrid/systemTopics");
    expect(topic.location).toBe("global");
    expect(topic.properties).toEqual({ source: "[subscription().id]", topicType: "Microsoft.Resources.Subscriptions" });
  });

  it("keeps the key secret and sends it as a bearer token", () => {
    expect(template.parameters.v19ApiKey.type).toBe("securestring");
    expect(sub.properties.destination.properties.deliveryAttributeMappings).toEqual([
      { name: "Authorization", type: "Static", properties: { value: "[concat('Bearer ', parameters('v19ApiKey'))]", isSecret: true } },
    ]);
  });

  it("sends only successful changes in the Event Grid schema the endpoint reads", () => {
    expect(sub.properties.eventDeliverySchema).toBe("EventGridSchema");
    expect(sub.properties.filter.includedEventTypes).toEqual([
      "Microsoft.Resources.ResourceWriteSuccess",
      "Microsoft.Resources.ResourceDeleteSuccess",
      "Microsoft.Resources.ResourceActionSuccess",
    ]);
    expect(sub.properties.destination.properties.maxEventsPerBatch).toBeLessThanOrEqual(500);
  });
});
