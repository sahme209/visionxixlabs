import "server-only";
import type { MachineState, ManagedServerSizeDef } from "./managedServers";
import { AWS_REQUEST_TIMEOUTS } from "@/lib/aws/awsRequestTimeouts";

/**
 * V19's own AWS account for V19-run servers. Configured only by environment variables; with any
 * of them missing nothing is launched and the reconciler reports "not_configured".
 *
 *   V19_MANAGED_AWS_REGION              e.g. us-east-1
 *   V19_MANAGED_AWS_ACCESS_KEY_ID       an IAM user limited to the ec2 actions below, tagged resources only
 *   V19_MANAGED_AWS_SECRET_ACCESS_KEY
 *   V19_MANAGED_AWS_SUBNET_ID           a public subnet
 *   V19_MANAGED_AWS_SECURITY_GROUP_ID   inbound 80 and 443 only (no SSH)
 */
export interface ManagedAwsConfig { region: string; accessKeyId: string; secretAccessKey: string; subnetId: string; securityGroupId: string }

export function managedAwsConfig(env: Record<string, string | undefined> = process.env): ManagedAwsConfig | null {
  const region = env.V19_MANAGED_AWS_REGION?.trim(), accessKeyId = env.V19_MANAGED_AWS_ACCESS_KEY_ID?.trim(), secretAccessKey = env.V19_MANAGED_AWS_SECRET_ACCESS_KEY?.trim();
  const subnetId = env.V19_MANAGED_AWS_SUBNET_ID?.trim(), securityGroupId = env.V19_MANAGED_AWS_SECURITY_GROUP_ID?.trim();
  if (!region || !accessKeyId || !secretAccessKey || !subnetId || !securityGroupId) return null;
  if (!/^[a-z]{2}-[a-z]+-\d$/.test(region) || !/^subnet-[0-9a-f]{8,17}$/.test(subnetId) || !/^sg-[0-9a-f]{8,17}$/.test(securityGroupId)) return null;
  return { region, accessKeyId, secretAccessKey, subnetId, securityGroupId };
}

/** Canonical's current Ubuntu 24.04 image, the system the V19 Hosting install script supports. */
const UBUNTU_AMI_PARAMETER = "/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id";

export interface ManagedMachines {
  launch(input: { size: ManagedServerSizeDef; userData: string; clientToken: string; tags: Record<string, string> }): Promise<{ instanceId: string }>;
  state(instanceId: string): Promise<MachineState>;
  start(instanceId: string): Promise<void>;
  stop(instanceId: string): Promise<void>;
  terminate(instanceId: string): Promise<void>;
}

function mapState(name: string | undefined): MachineState {
  switch (name) {
    case "pending": return "pending";
    case "running": return "running";
    case "stopping": return "stopping";
    case "stopped": return "stopped";
    case "shutting-down": case "terminated": return "terminated";
    default: return "none";
  }
}

export async function awsManagedMachines(cfg: ManagedAwsConfig): Promise<ManagedMachines> {
  const ec2 = await import("@aws-sdk/client-ec2");
  const ssm = await import("@aws-sdk/client-ssm");
  const credentials = { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey };
  const client = new ec2.EC2Client({ region: cfg.region, credentials, ...AWS_REQUEST_TIMEOUTS });
  const params = new ssm.SSMClient({ region: cfg.region, credentials, ...AWS_REQUEST_TIMEOUTS });
  return {
    async launch({ size, userData, clientToken, tags }) {
      const ami = (await params.send(new ssm.GetParameterCommand({ Name: UBUNTU_AMI_PARAMETER }))).Parameter?.Value;
      if (!ami || !/^ami-[0-9a-f]{8,17}$/.test(ami)) throw new Error("ubuntu_image_unavailable");
      const tagList = Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));
      const out = await client.send(new ec2.RunInstancesCommand({
        ImageId: ami, InstanceType: size.instanceType as never, MinCount: 1, MaxCount: 1, ClientToken: clientToken,
        UserData: Buffer.from(userData, "utf8").toString("base64"),
        NetworkInterfaces: [{ DeviceIndex: 0, SubnetId: cfg.subnetId, Groups: [cfg.securityGroupId], AssociatePublicIpAddress: true }],
        BlockDeviceMappings: [{ DeviceName: "/dev/sda1", Ebs: { VolumeSize: size.diskGb, VolumeType: "gp3", DeleteOnTermination: true, Encrypted: true } }],
        MetadataOptions: { HttpTokens: "required", HttpEndpoint: "enabled" },
        CreditSpecification: { CpuCredits: "standard" },
        TagSpecifications: [{ ResourceType: "instance", Tags: tagList }, { ResourceType: "volume", Tags: tagList }],
      }));
      const instanceId = out.Instances?.[0]?.InstanceId;
      if (!instanceId) throw new Error("launch_returned_no_instance");
      return { instanceId };
    },
    async state(instanceId) {
      try {
        const out = await client.send(new ec2.DescribeInstancesCommand({ InstanceIds: [instanceId] }));
        return mapState(out.Reservations?.[0]?.Instances?.[0]?.State?.Name);
      } catch (e) {
        if (e instanceof Error && /InvalidInstanceID\.NotFound/.test(e.name + e.message)) return "terminated";
        throw e;
      }
    },
    async start(instanceId) { await client.send(new ec2.StartInstancesCommand({ InstanceIds: [instanceId] })); },
    async stop(instanceId) { await client.send(new ec2.StopInstancesCommand({ InstanceIds: [instanceId] })); },
    async terminate(instanceId) { await client.send(new ec2.TerminateInstancesCommand({ InstanceIds: [instanceId] })); },
  };
}
