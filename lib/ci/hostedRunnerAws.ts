import "server-only";
import type { HostedSpeedDef } from "./hostedRunners";
import type { ManagedAwsConfig } from "@/lib/hosting/managedServerAws";
import { AWS_REQUEST_TIMEOUTS } from "@/lib/aws/awsRequestTimeouts";

/**
 * Machines for V19-hosted runners, on V19's own AWS account (the same settings as V19-run servers,
 * lib/hosting/managedServerAws.ts). Arm Ubuntu 24.04, no inbound ports needed (the agent only calls
 * out), encrypted disk deleted with the machine, and "terminate on shutdown": the boot script's own
 * shutdown timer removes the machine even if V19 never asks.
 */
const UBUNTU_ARM_AMI_PARAMETER = "/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id";
const DISK_GB = 30;

export interface HostedMachines {
  launch(input: { speed: HostedSpeedDef; userData: string; clientToken: string; tags: Record<string, string> }): Promise<{ instanceId: string }>;
  /** True while AWS still has the machine (pending, running or stopping). */
  alive(instanceId: string): Promise<boolean>;
  terminate(instanceId: string): Promise<void>;
}

export async function awsHostedMachines(cfg: ManagedAwsConfig): Promise<HostedMachines> {
  const ec2 = await import("@aws-sdk/client-ec2");
  const ssm = await import("@aws-sdk/client-ssm");
  const credentials = { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey };
  const client = new ec2.EC2Client({ ...AWS_REQUEST_TIMEOUTS, region: cfg.region, credentials });
  const params = new ssm.SSMClient({ ...AWS_REQUEST_TIMEOUTS, region: cfg.region, credentials });
  return {
    async launch({ speed, userData, clientToken, tags }) {
      const ami = (await params.send(new ssm.GetParameterCommand({ Name: UBUNTU_ARM_AMI_PARAMETER }))).Parameter?.Value;
      if (!ami || !/^ami-[0-9a-f]{8,17}$/.test(ami)) throw new Error("ubuntu_image_unavailable");
      const tagList = Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));
      const out = await client.send(new ec2.RunInstancesCommand({
        ImageId: ami, InstanceType: speed.instanceType as never, MinCount: 1, MaxCount: 1, ClientToken: clientToken,
        UserData: Buffer.from(userData, "utf8").toString("base64"),
        InstanceInitiatedShutdownBehavior: "terminate",
        NetworkInterfaces: [{ DeviceIndex: 0, SubnetId: cfg.subnetId, Groups: [cfg.securityGroupId], AssociatePublicIpAddress: true }],
        BlockDeviceMappings: [{ DeviceName: "/dev/sda1", Ebs: { VolumeSize: DISK_GB, VolumeType: "gp3", DeleteOnTermination: true, Encrypted: true } }],
        MetadataOptions: { HttpTokens: "required", HttpEndpoint: "enabled" },
        TagSpecifications: [{ ResourceType: "instance", Tags: tagList }, { ResourceType: "volume", Tags: tagList }],
      }));
      const instanceId = out.Instances?.[0]?.InstanceId;
      if (!instanceId) throw new Error("launch_returned_no_instance");
      return { instanceId };
    },
    async alive(instanceId) {
      try {
        const out = await client.send(new ec2.DescribeInstancesCommand({ InstanceIds: [instanceId] }));
        const state = out.Reservations?.[0]?.Instances?.[0]?.State?.Name;
        return state === "pending" || state === "running" || state === "stopping" || state === "stopped";
      } catch (e) {
        if (e instanceof Error && /InvalidInstanceID\.NotFound/.test(e.name + e.message)) return false;
        throw e;
      }
    },
    async terminate(instanceId) { await client.send(new ec2.TerminateInstancesCommand({ InstanceIds: [instanceId] })); },
  };
}
