# Octopus Deploy feature inventory

Compiled 2026-12-01 from public octopus.com/docs navigation and section overview pages fetched in this session. One row per discrete user-facing feature; every URL was seen during research (all on octopus.com/docs except the Terraform provider row, which links to its GitHub repo as returned by search). Descriptions are short paraphrases of the doc titles/overviews; where a detail was not re-verified it is noted.

| ID | Area | Feature | What it does | Doc URL |
|---|---|---|---|---|
| O-001 | Projects | Projects | Container for a deployment process, variables, runbooks and settings for one application/service | https://octopus.com/docs/projects |
| O-002 | Projects | Project groups | Organize projects into named groups | https://octopus.com/docs/projects/setting-up-projects |
| O-003 | Projects | Pipeline explorer | Visual explorer of a project's pipeline | https://octopus.com/docs/projects/pipeline-explorer |
| O-004 | Projects | Project dashboard | Per-project view of releases deployed to each environment | https://octopus.com/docs/projects/project-dashboard |
| O-005 | Projects | Environment status | View which release is in which environment for a project | https://octopus.com/docs/projects/environment-status |
| O-006 | Projects | Release badges | Embeddable badges showing release/deployment status | https://octopus.com/docs/projects/badges |
| O-007 | Projects | Project recommendations | Octopus-generated recommendations to improve project configuration | https://octopus.com/docs/projects/recommendations |
| O-008 | Projects | Export/import projects | Export projects from one space/instance and import them into another | https://octopus.com/docs/projects/export-import |
| O-009 | Projects | Coordinating multiple projects | Orchestrate releases across several dependent projects | https://octopus.com/docs/projects/coordinating-multiple-projects |
| O-010 | Projects | Deploy a Release step | Step that deploys a release of another project (release orchestration) | https://octopus.com/docs/projects/coordinating-multiple-projects/deploy-release-step |
| O-011 | Projects | Project coordination code samples | Scripted samples for coordinating multiple projects | https://octopus.com/docs/projects/coordinating-multiple-projects/project-coordination-code-samples |
| O-012 | Projects | Bulk tenant connection | Connect many tenants to a project in one operation | https://octopus.com/docs/projects/tenants/bulk-connection |
| O-013 | Deployment process | Deployment process | Ordered set of steps Octopus orchestrates for a project (one process per project) | https://octopus.com/docs/projects/deployment-process |
| O-014 | Deployment process | Steps | Individual actions in a process (scripts, package deploys, notifications, etc.) | https://octopus.com/docs/projects/steps |
| O-015 | Deployment process | Parallel steps / start trigger | Run a step in parallel with the previous step or wait for it to finish | https://octopus.com/docs/projects/steps/conditions |
| O-016 | Deployment process | Run on server or worker | Run script steps on the Octopus Server or on a worker (dynamic worker on Cloud) | https://octopus.com/docs/projects/deployment-process |
| O-017 | Deployment process | Environment step conditions | Run a step on all, only selected, or all-except-selected environments | https://octopus.com/docs/projects/steps/conditions |
| O-018 | Deployment process | Channel step conditions | Limit a step to deployments through specific channels | https://octopus.com/docs/projects/steps/conditions |
| O-019 | Deployment process | Run conditions | Run step on success, on failure, always, or when a variable expression is true | https://octopus.com/docs/projects/steps/conditions |
| O-020 | Deployment process | Machine-level run conditions | Use machine-level output variables to decide per machine whether a step runs | https://octopus.com/docs/projects/steps/conditions |
| O-021 | Deployment process | Package acquisition timing | Choose whether packages are acquired before/after a step or let Octopus decide | https://octopus.com/docs/projects/steps/conditions |
| O-022 | Deployment process | Required steps | Mark a step so it cannot be skipped when creating a deployment | https://octopus.com/docs/projects/steps/conditions |
| O-023 | Deployment process | Step retries | Automatically retry a failed step up to three times with backoff interval | https://octopus.com/docs/projects/steps/conditions |
| O-024 | Deployment process | Execution timeouts | Cancel a step if its execution timeout elapses | https://octopus.com/docs/projects/steps/conditions |
| O-025 | Deployment process | Max parallelism (rolling window) | Octopus.Action.MaxParallelism controls how many machines run a step concurrently | https://octopus.com/docs/projects/steps/conditions |
| O-026 | Deployment process | Execution containers for workers | Run steps inside a container image on a worker | https://octopus.com/docs/projects/steps/execution-containers-for-workers |
| O-027 | Deployment process | Artifacts | Collect files produced during a deployment and attach them to the task | https://octopus.com/docs/projects/deployment-process/artifacts |
| O-028 | Deployment process | Deployment performance tuning | Guidance/settings to improve deployment process performance | https://octopus.com/docs/projects/deployment-process/performance |
| O-029 | Step templates | Built-in step templates | Library of steps shipped with Octopus | https://octopus.com/docs/projects/built-in-step-templates |
| O-030 | Step templates | Email notification step | Send an email from a deployment or runbook | https://octopus.com/docs/projects/built-in-step-templates/email-notifications |
| O-031 | Step templates | Manual intervention and approval step | Pause execution until a user approves/rejects or performs a manual action | https://octopus.com/docs/projects/built-in-step-templates/manual-intervention-and-approvals |
| O-032 | Step templates | Send a Slack message step | Post a message to Slack from a process | https://octopus.com/docs/projects/built-in-step-templates/send-slack-message |
| O-033 | Step templates | Send a Microsoft Teams message step | Post a message to Microsoft Teams from a process | https://octopus.com/docs/projects/built-in-step-templates/send-teams-message |
| O-034 | Step templates | Health check step | Run a health check on targets mid-deployment (e.g., include new elastic targets) | https://octopus.com/docs/projects/built-in-step-templates/health-check |
| O-035 | Step templates | Automatic step template updates | Built-in step templates update automatically | https://octopus.com/docs/projects/built-in-step-templates/automatic-updates |
| O-036 | Step templates | Community step templates | Import from the community library of contributed step templates (300+ total templates) | https://octopus.com/docs/projects/community-step-templates |
| O-037 | Step templates | Custom step templates | Create reusable organization-specific step templates with parameters | https://octopus.com/docs/projects/custom-step-templates |
| O-038 | Step templates | Custom step templates stored in Git | Store custom step templates in a Git repository | https://octopus.com/docs/projects/custom-step-templates/custom-step-templates-stored-in-git |
| O-039 | Step templates | Updating step templates | Propagate step template version updates to usages | https://octopus.com/docs/projects/updating-step-templates |
| O-040 | Configuration features | Configuration features | Optional per-step features that configure software for each environment | https://octopus.com/docs/projects/steps/configuration-features |
| O-041 | Configuration features | Custom installation directory | Deploy a package to a specified directory instead of the default | https://octopus.com/docs/projects/steps/configuration-features/custom-installation-directory |
| O-042 | Configuration features | IIS website and app pool feature | Create/configure IIS websites, applications, virtual directories and app pools | https://octopus.com/docs/projects/steps/configuration-features/iis-website-and-application-pool |
| O-043 | Configuration features | Windows Service feature | Install/configure a package as a Windows service | https://octopus.com/docs/projects/steps/configuration-features/windows-services |
| O-044 | Configuration features | Structured configuration variables | Replace values in JSON/YAML/XML/properties files using variables | https://octopus.com/docs/projects/steps/configuration-features/structured-configuration-variables-feature |
| O-045 | Configuration features | .NET XML configuration variables | Replace appSettings/connectionStrings in .NET config files | https://octopus.com/docs/projects/steps/configuration-features/xml-configuration-variables-feature |
| O-046 | Configuration features | .NET configuration transforms | Apply Web.Release.config-style transforms per environment | https://octopus.com/docs/projects/steps/configuration-features/configuration-transforms |
| O-047 | Configuration features | Environment-specific transforms with sensitive values | Use transforms combined with sensitive variables | https://octopus.com/docs/projects/steps/configuration-features/configuration-transforms/environment-specific-transforms-with-sensitive-values |
| O-048 | Configuration features | Substitute variables in templates | Run Octopus variable substitution over arbitrary files in a package | https://octopus.com/docs/projects/steps/configuration-features/substitute-variables-in-templates |
| O-049 | Configuration features | NGINX web server feature | Configure NGINX virtual hosts as part of a package deployment | https://octopus.com/docs/projects/steps/configuration-features/nginx-web-server |
| O-050 | Scripts | Custom scripts | Run custom scripts as part of deployments and runbooks | https://octopus.com/docs/deployments/custom-scripts |
| O-051 | Scripts | Run a Script step | Built-in step to run an inline/packaged script (languages not re-verified in this pass) | https://octopus.com/docs/deployments/custom-scripts/run-a-script-step |
| O-052 | Scripts | Scripts in packages | Execute scripts that ship inside a package (e.g., pre/post deploy) | https://octopus.com/docs/deployments/custom-scripts/scripts-in-packages |
| O-053 | Scripts | Reference files within a package | Reference other files in the package from a script | https://octopus.com/docs/deployments/custom-scripts/scripts-in-packages/reference-files-within-a-package |
| O-054 | Scripts | Using variables in scripts | Read Octopus variables inside scripts | https://octopus.com/docs/deployments/custom-scripts/using-variables-in-scripts |
| O-055 | Scripts | Passing parameters to scripts | Pass parameters to script steps | https://octopus.com/docs/deployments/custom-scripts/passing-parameters-to-scripts |
| O-056 | Scripts | Logging messages from scripts | Write log levels/highlights to the task log from scripts | https://octopus.com/docs/deployments/custom-scripts/logging-messages-in-scripts |
| O-057 | Scripts | Script error handling | Control how script failures fail the step | https://octopus.com/docs/deployments/custom-scripts/error-handling |
| O-058 | Scripts | Script output variables | Set output variables in a script for use by later steps | https://octopus.com/docs/deployments/custom-scripts/output-variables |
| O-059 | Scripts | Raw scripting | Run scripts over SSH without Calamari/bootstrapping | https://octopus.com/docs/deployments/custom-scripts/raw-scripting |
| O-060 | Scripts | Azure CLI and PowerShell scripts | Run scripts authenticated against an Azure account | https://octopus.com/docs/deployments/custom-scripts/azure-powershell-scripts |
| O-061 | Scripts | AWS CLI and PowerShell scripts | Run scripts authenticated against an AWS account | https://octopus.com/docs/deployments/custom-scripts/aws-cli-scripts |
| O-062 | Scripts | Service Fabric PowerShell scripts | Run scripts against a Service Fabric cluster | https://octopus.com/docs/deployments/custom-scripts/service-fabric-powershell-scripts |
| O-063 | Scripts | PowerShell Core | Run scripts with PowerShell Core | https://octopus.com/docs/deployments/custom-scripts/powershell-core |
| O-064 | Scripts | Debugging PowerShell scripts | Attach a debugger to PowerShell scripts, including on remote machines | https://octopus.com/docs/deployments/custom-scripts/debugging-powershell-scripts |
| O-065 | Scripts | Script modules | Shared script libraries included into script steps | https://octopus.com/docs/deployments/custom-scripts/script-modules |
| O-066 | Scripts | Google Cloud CLI scripts | Run gcloud scripts authenticated with a Google Cloud account | https://octopus.com/docs/deployments/google-cloud/run-gcloud-script |
| O-067 | Scripts | Script integrity | Protections for integrity of scripts Octopus executes | https://octopus.com/docs/security/script-integrity |
| O-068 | Kubernetes | Kubernetes deployments | First-class Kubernetes deployment support | https://octopus.com/docs/kubernetes |
| O-069 | Kubernetes | Kubernetes agent target | In-cluster polling agent that registers the cluster as a deployment target | https://octopus.com/docs/kubernetes/targets/kubernetes-agent |
| O-070 | Kubernetes | Kubernetes agent permissions | Configure the RBAC the agent uses | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/permissions |
| O-071 | Kubernetes | Kubernetes agent granular permissions | Fine-grained permission restrictions for the agent | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/granular-permissions |
| O-072 | Kubernetes | Kubernetes agent on OpenShift | Run the agent on OpenShift | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/openshift |
| O-073 | Kubernetes | Kubernetes monitor | Agent component that monitors cluster resource state | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/kubernetes-monitor |
| O-074 | Kubernetes | Kubernetes agent storage | Configure agent work storage | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/storage |
| O-075 | Kubernetes | Calamari image volume | Supply the Calamari image via a volume for the agent | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/calamari-image-volume |
| O-076 | Kubernetes | Kubernetes agent automated installation | Install the agent via automation (e.g., Helm/Terraform) | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/automated-installation |
| O-077 | Kubernetes | Kubernetes agent HA cluster support | Run the agent on high-availability clusters | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/ha-cluster-support |
| O-078 | Kubernetes | Kubernetes agent upgrading | Upgrade the agent | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/upgrading |
| O-079 | Kubernetes | Kubernetes version support policy | Supported Kubernetes versions policy | https://octopus.com/docs/kubernetes/targets/kubernetes-agent/supported-versions-policy |
| O-080 | Kubernetes | Kubernetes API target | Agentless target connecting directly to the cluster API | https://octopus.com/docs/kubernetes/targets/kubernetes-api |
| O-081 | Kubernetes | OpenShift cluster target | Kubernetes API target for OpenShift | https://octopus.com/docs/kubernetes/targets/kubernetes-api/openshift |
| O-082 | Kubernetes | Rancher cluster target | Kubernetes API target for Rancher-managed clusters | https://octopus.com/docs/kubernetes/targets/kubernetes-api/rancher |
| O-083 | Kubernetes | Deploy Kubernetes YAML step | Apply raw Kubernetes YAML manifests | https://octopus.com/docs/kubernetes/steps/yaml |
| O-084 | Kubernetes | Deploy a Helm chart step | Install/upgrade a Helm chart | https://octopus.com/docs/kubernetes/steps/helm |
| O-085 | Kubernetes | Deploy with Kustomize step | Deploy using Kustomize overlays | https://octopus.com/docs/kubernetes/steps/kustomize |
| O-086 | Kubernetes | Configure and apply Kubernetes resources step | Form-based deployment/containers configuration | https://octopus.com/docs/kubernetes/steps/kubernetes-resources |
| O-087 | Kubernetes | Configure and apply Kubernetes Service step | Form-based Service creation | https://octopus.com/docs/kubernetes/steps/kubernetes-service |
| O-088 | Kubernetes | Configure and apply Kubernetes Ingress step | Form-based Ingress creation | https://octopus.com/docs/kubernetes/steps/kubernetes-ingress |
| O-089 | Kubernetes | Deployment verification | Verify Kubernetes deployments in Octopus | https://octopus.com/docs/kubernetes/deployment-verification |
| O-090 | Kubernetes | Applied manifests | View the manifests applied during a deployment | https://octopus.com/docs/kubernetes/deployment-verification/applied-manifests |
| O-091 | Kubernetes | Applied manifest diffs | Diff applied manifests between deployments | https://octopus.com/docs/kubernetes/deployment-verification/applied-manifests/diffs |
| O-092 | Kubernetes | Server-side apply | Use Kubernetes server-side apply | https://octopus.com/docs/kubernetes/resources/server-side-apply |
| O-093 | Kubernetes | kubectl support | kubectl usage and version guidance | https://octopus.com/docs/kubernetes/resources/kubectl |
| O-094 | Kubernetes | Kubernetes rollbacks | Roll back a Kubernetes deployment | https://octopus.com/docs/kubernetes/tutorials/kubernetes-rollbacks |
| O-095 | Kubernetes | Track third-party Helm charts | Automatically track and deploy new versions of third-party Helm charts | https://octopus.com/docs/kubernetes/tutorials/automatically-track-third-party-helm-charts |
| O-096 | Kubernetes | Kubernetes Live Object Status | Live health/status of deployed Kubernetes objects | https://octopus.com/docs/kubernetes/live-object-status |
| O-097 | Kubernetes | Orphaned objects management | Detect and manage objects no longer in the deployment | https://octopus.com/docs/kubernetes/live-object-status/orphaned-objects |
| O-098 | Argo CD | Argo CD integration | Promote Argo CD Applications through Octopus lifecycles | https://octopus.com/docs/argo-cd |
| O-099 | Argo CD | Argo CD instances | Connect Argo CD instances and map Applications to Octopus projects | https://octopus.com/docs/argo-cd/instances |
| O-100 | Argo CD | Argo CD authentication | Configure the Argo CD user Octopus uses | https://octopus.com/docs/argo-cd/instances/argo-user |
| O-101 | Argo CD | Argo CD gateway automated install | Install the Argo CD gateway via automation | https://octopus.com/docs/argo-cd/instances/automated-installation |
| O-102 | Argo CD | AWS managed Argo CD | Connect to AWS-managed Argo CD | https://octopus.com/docs/argo-cd/instances/aws-managed-argo-cd |
| O-103 | Argo CD | Argo CD gateway Helm values | Configure the gateway Helm chart | https://octopus.com/docs/argo-cd/instances/helm-chart-values |
| O-104 | Argo CD | Terraform bootstrap | Bootstrap Argo CD connection with Terraform | https://octopus.com/docs/argo-cd/instances/terraform-bootstrap |
| O-105 | Argo CD | Pulumi bootstrap | Bootstrap Argo CD connection with Pulumi | https://octopus.com/docs/argo-cd/instances/pulumi-bootstrap |
| O-106 | Argo CD | Update Argo CD application image tags step | Commit image tag updates to the Application's Git source | https://octopus.com/docs/argo-cd/steps/update-application-image-tags |
| O-107 | Argo CD | Update Argo CD application manifests step | Commit manifest updates to the Application's Git source | https://octopus.com/docs/argo-cd/steps/update-application-manifests |
| O-108 | Argo CD | Wait for Argo CD applications step | Wait for Applications to sync/become healthy | https://octopus.com/docs/argo-cd/steps/wait-for-argo-cd-applications |
| O-109 | Argo CD | Annotated application view | View Argo CD Applications annotated for Octopus | https://octopus.com/docs/argo-cd/steps/argo-cd-applications-view |
| O-110 | Argo CD | Scoping annotations | Annotations that scope Argo resources to projects/environments/tenants | https://octopus.com/docs/argo-cd/annotations |
| O-111 | Argo CD | Cluster annotations | Cluster-level scoping annotations | https://octopus.com/docs/argo-cd/annotations/cluster-annotations |
| O-112 | Argo CD | Helm annotations | Helm-specific annotations | https://octopus.com/docs/argo-cd/annotations/helm-annotations |
| O-113 | Argo CD | Argo CD live object status | Live status of Argo-managed resources | https://octopus.com/docs/argo-cd/live-object-status |
| O-114 | Argo CD | Git drift detection | Detect drift between Git and live cluster state | https://octopus.com/docs/argo-cd/live-object-status/git-drift-detection |
| O-115 | Cloud: AWS | AWS deployments | Built-in steps for AWS | https://octopus.com/docs/deployments/aws |
| O-116 | Cloud: AWS | Create S3 bucket step | Create an Amazon S3 bucket | https://octopus.com/docs/deployments/aws/aws-s3-create-bucket |
| O-117 | Cloud: AWS | Upload to S3 step | Upload package/files to S3 | https://octopus.com/docs/deployments/aws/s3 |
| O-118 | Cloud: AWS | Deploy CloudFormation template step | Create/update a CloudFormation stack | https://octopus.com/docs/deployments/aws/cloudformation |
| O-119 | Cloud: AWS | Delete CloudFormation stack step | Remove a CloudFormation stack | https://octopus.com/docs/deployments/aws/removecloudformation |
| O-120 | Cloud: AWS | Deploy Amazon ECS service step | Deploy a service to ECS | https://octopus.com/docs/deployments/aws/ecs |
| O-121 | Cloud: AWS | Update Amazon ECS service step | Update an existing ECS service | https://octopus.com/docs/deployments/aws/ecs-update-service |
| O-122 | Cloud: AWS | Amazon ECS cluster target | Register an ECS cluster as a deployment target | https://octopus.com/docs/infrastructure/deployment-targets/amazon-ecs-cluster-target |
| O-123 | Cloud: Azure | Azure deployments | Built-in steps for Azure | https://octopus.com/docs/deployments/azure |
| O-124 | Cloud: Azure | Azure Web App deploy | Deploy packages to Azure Web Apps | https://octopus.com/docs/deployments/azure/deploying-a-package-to-an-azure-web-app |
| O-125 | Cloud: Azure | Azure WebJobs | Deploy WebJobs | https://octopus.com/docs/deployments/azure/deploying-a-package-to-an-azure-web-app/deploying-web-jobs |
| O-126 | Cloud: Azure | Azure deployment slots | Deploy to and swap Web App deployment slots | https://octopus.com/docs/deployments/azure/deploying-a-package-to-an-azure-web-app/using-deployment-slots-with-azure-web-apps |
| O-127 | Cloud: Azure | Azure Service Fabric deploy | Deploy a package to a Service Fabric cluster | https://octopus.com/docs/deployments/azure/service-fabric/deploying-a-package-to-a-service-fabric-cluster |
| O-128 | Cloud: Azure | Service Fabric secure connection | Connect to Service Fabric with client certs or Entra ID | https://octopus.com/docs/deployments/azure/service-fabric/connecting-securely-with-client-certificates |
| O-129 | Cloud: Azure | Running Azure PowerShell | Run Azure PowerShell/CLI with configurable module/CLI versions | https://octopus.com/docs/deployments/azure/running-azure-powershell |
| O-130 | Cloud: Azure | Azure environments (sovereign clouds) | Target non-public Azure clouds | https://octopus.com/docs/deployments/azure/azure-environments |
| O-131 | Cloud: Azure | Azure App Service Environments | Deploy to ASEs | https://octopus.com/docs/deployments/azure/ase |
| O-132 | Cloud: Azure | Azure Web App target | Register Azure Web App as a deployment target | https://octopus.com/docs/infrastructure/deployment-targets/azure/web-app-targets |
| O-133 | Cloud: Azure | Azure Service Fabric cluster target | Register Service Fabric cluster as a target | https://octopus.com/docs/infrastructure/deployment-targets/azure/service-fabric-cluster-targets |
| O-134 | Cloud: GCP | Google Cloud deployments | Google Cloud support | https://octopus.com/docs/deployments/google-cloud |
| O-135 | IaC | Terraform steps | Built-in Terraform plan/apply/destroy steps | https://octopus.com/docs/deployments/terraform/working-with-built-in-steps |
| O-136 | IaC | Terraform plan | Plan changes from Terraform templates | https://octopus.com/docs/deployments/terraform/plan-terraform |
| O-137 | IaC | Terraform apply | Apply Terraform template changes | https://octopus.com/docs/deployments/terraform/apply-terraform-changes |
| O-138 | IaC | Terraform output variables | Expose Terraform outputs as Octopus variables | https://octopus.com/docs/deployments/terraform/terraform-output-variables |
| O-139 | IaC | Terraform plugin cache | Cache Terraform provider plugins | https://octopus.com/docs/deployments/terraform/plugin-cache |
| O-140 | Platforms | Windows deployments | Deploy to Windows servers | https://octopus.com/docs/deployments/windows |
| O-141 | Platforms | IIS websites and app pools | Deploy websites to IIS | https://octopus.com/docs/deployments/windows/iis-websites-and-application-pools |
| O-142 | Platforms | Windows services | Deploy Windows services | https://octopus.com/docs/deployments/windows/windows-services |
| O-143 | Platforms | Virtual hard drive deployments | Deploy VHDs | https://octopus.com/docs/deployments/windows/virtual-hard-drive-deployments |
| O-144 | Platforms | .NET / ASP.NET Core deployments | Deploy .NET apps | https://octopus.com/docs/deployments/dotnet/netcore-webapp |
| O-145 | Platforms | Docker container deployments | Run Docker containers, including networking | https://octopus.com/docs/deployments/docker |
| O-146 | Platforms | Java applications | Deploy Java apps (Tomcat/WildFly etc.) | https://octopus.com/docs/deployments/java |
| O-147 | Platforms | NGINX deployments | Deploy apps behind NGINX | https://octopus.com/docs/deployments/nginx |
| O-148 | Platforms | Node.js deployments | Deploy Node apps to Linux | https://octopus.com/docs/deployments/node-js |
| O-149 | Platforms | HTML/JavaScript deployments | Deploy static web apps | https://octopus.com/docs/deployments/html-and-javascript-application-deployments |
| O-150 | Databases | Database deployments | Deploy database changes | https://octopus.com/docs/deployments/databases |
| O-151 | Databases | SQL Server DACPAC | Deploy SQL Server DACPACs | https://octopus.com/docs/deployments/databases/sql-server/dacpac |
| O-152 | Databases | Redgate SQL Change Automation | Deploy via Redgate | https://octopus.com/docs/deployments/databases/sql-server/redgate |
| O-153 | Databases | MySQL Flyway | Deploy MySQL with Flyway | https://octopus.com/docs/deployments/databases/mysql-flyway |
| O-154 | Databases | DB approval patterns | Manual/automatic approval patterns for DB changes | https://octopus.com/docs/deployments/databases/common-patterns/manual-approvals |
| O-155 | Databases | Ad-hoc data change scripts | Run ad-hoc data change scripts with governance | https://octopus.com/docs/deployments/databases/common-patterns/adhoc-data-changes |
| O-156 | Databases | DB backups and rollbacks | Backup/rollback patterns | https://octopus.com/docs/deployments/databases/common-patterns/backups-rollbacks |
| O-157 | Git | Commit to Git step | Commit files to a Git repository from a process | https://octopus.com/docs/deployments/git/commit-to-git |
| O-158 | Certificates | Certificate library | Store and manage X.509 certificates | https://octopus.com/docs/deployments/certificates |
| O-159 | Certificates | Add a certificate | Upload a certificate to Octopus | https://octopus.com/docs/deployments/certificates/add-certificate |
| O-160 | Certificates | Certificate chains | Store certificates with chains | https://octopus.com/docs/deployments/certificates/certificate-chains |
| O-161 | Certificates | Import certificate to Windows store step | Import into the Windows certificate store | https://octopus.com/docs/deployments/certificates/import-certificate-step |
| O-162 | Certificates | Import certificates into Tomcat | Configure Tomcat certificates | https://octopus.com/docs/deployments/certificates/tomcat-certificate-import |
| O-163 | Certificates | Import certificates into WildFly/JBoss | Configure WildFly/JBoss EAP certificates | https://octopus.com/docs/deployments/certificates/wildfly-certificate-import |
| O-164 | Certificates | Export certificate | Export a stored certificate | https://octopus.com/docs/deployments/certificates/export-certificate |
| O-165 | Certificates | Export to Java KeyStore | Export certificate to a Java KeyStore | https://octopus.com/docs/deployments/certificates/java-keystore-export |
| O-166 | Certificates | Replace certificate | Replace a certificate while keeping references | https://octopus.com/docs/deployments/certificates/replace-certificate |
| O-167 | Certificates | Archive/delete certificates | Archive or delete certificates | https://octopus.com/docs/deployments/certificates/archiving-and-deleting-certificates |
| O-168 | Certificates | Certificate variables | Reference certificates via variables | https://octopus.com/docs/projects/variables/certificate-variables |
| O-169 | Packages | Packages | Deploy packaged applications | https://octopus.com/docs/deployments/packages |
| O-170 | Packages | Dynamic package selection | Select packages at deployment time | https://octopus.com/docs/deployments/packages/dynamically-selecting-packages |
| O-171 | Packages | Delta compression | Transfer only package deltas to targets | https://octopus.com/docs/deployments/packages/delta-compression-for-package-transfers |
| O-172 | Packages | Stage package uploads | Stage packages before deployment | https://octopus.com/docs/deployments/packages/stage-package-uploads |
| O-173 | Packages | Package feature ordering | Order of package deployment features | https://octopus.com/docs/deployments/packages/package-deployment-feature-ordering |
| O-174 | Packages | Deploy packages to Octopus Server | Deploy packages onto the server itself | https://octopus.com/docs/deployments/packages/deploy-packages-to-your-octopus-server |
| O-175 | Packages | Transfer package step | Copy a package to a target without deploying | https://octopus.com/docs/deployments/packages/transfer-package |
| O-176 | Packaging | Create packages | Create deployable packages | https://octopus.com/docs/packaging-applications/create-packages |
| O-177 | Packaging | Versioning schemes | Supported package versioning schemes | https://octopus.com/docs/packaging-applications/create-packages/versioning |
| O-178 | Packaging | Package with Octopus CLI | Create zip/NuGet packages via CLI | https://octopus.com/docs/packaging-applications/create-packages/octopus-cli |
| O-179 | Packaging | OctoPack | Create NuGet packages from MSBuild | https://octopus.com/docs/packaging-applications/create-packages/octopack |
| O-180 | Packaging | Build information | Attach commits/work items/build URLs to packages | https://octopus.com/docs/packaging-applications/build-servers/build-information |
| O-181 | Build servers | Build server integration | Integrations for CI servers | https://octopus.com/docs/packaging-applications/build-servers |
| O-182 | Build servers | GitHub Actions | Octopus GitHub Actions | https://octopus.com/docs/packaging-applications/build-servers/github-actions |
| O-183 | Build servers | Azure DevOps extension | Octopus Azure DevOps/TFS extension | https://octopus.com/docs/packaging-applications/build-servers/tfs-azure-devops/using-octopus-extension |
| O-184 | Build servers | Jenkins plugin | Jenkins integration incl. Pipeline | https://octopus.com/docs/packaging-applications/build-servers/jenkins |
| O-185 | Build servers | TeamCity plugin | TeamCity integration | https://octopus.com/docs/packaging-applications/build-servers/teamcity |
| O-186 | Build servers | Bamboo | Bamboo integration | https://octopus.com/docs/packaging-applications/build-servers/bamboo |
| O-187 | Build servers | BitBucket Pipelines | BitBucket Pipelines integration | https://octopus.com/docs/packaging-applications/build-servers/bitbucket-pipelines |
| O-188 | Build servers | Buildkite | Buildkite integration | https://octopus.com/docs/packaging-applications/build-servers/buildkite |
| O-189 | Build servers | Codefresh | Codefresh integration | https://octopus.com/docs/packaging-applications/build-servers/codefresh-pipelines |
| O-190 | Build servers | AppVeyor | AppVeyor integration | https://octopus.com/docs/packaging-applications/build-servers/appveyor |
| O-191 | Build servers | Continua CI | Continua CI integration | https://octopus.com/docs/packaging-applications/build-servers/continua-ci |
| O-192 | Feeds | Package repositories | Supported package feeds | https://octopus.com/docs/packaging-applications/package-repositories |
| O-193 | Feeds | Built-in package repository | Octopus-hosted package feed | https://octopus.com/docs/packaging-applications/package-repositories/built-in-repository |
| O-194 | Feeds | Docker container registry feed | Docker/OCI registry feeds | https://octopus.com/docs/packaging-applications/package-repositories/docker-registries |
| O-195 | Feeds | GitHub repository feeds | Use GitHub releases/tags as packages | https://octopus.com/docs/packaging-applications/package-repositories/github-feeds |
| O-196 | Feeds | Maven feeds | Maven repositories | https://octopus.com/docs/packaging-applications/package-repositories/maven-feeds |
| O-197 | Feeds | NPM feeds | npm registries | https://octopus.com/docs/packaging-applications/package-repositories/npm-feeds |
| O-198 | Feeds | NuGet feeds | NuGet repositories | https://octopus.com/docs/packaging-applications/package-repositories/nuget-feeds |
| O-199 | Feeds | Python feeds | Python package indexes | https://octopus.com/docs/packaging-applications/package-repositories/python-feeds |
| O-200 | Feeds | Artifactory generic feeds | Artifactory generic repos | https://octopus.com/docs/packaging-applications/package-repositories/artifactory-generic-feeds |
| O-201 | Feeds | AWS S3 bucket feeds | S3 as package feed | https://octopus.com/docs/packaging-applications/package-repositories/s3-feeds |
| O-202 | Feeds | Google Cloud Storage feeds | GCS as package feed | https://octopus.com/docs/packaging-applications/package-repositories/gcs-feeds |
| O-203 | Feeds | AWS ECR | Elastic Container Registry guide | https://octopus.com/docs/packaging-applications/package-repositories/guides/container-registries/amazon-ec2-container-services |
| O-204 | Feeds | Azure Container Registry | ACR guide | https://octopus.com/docs/packaging-applications/package-repositories/guides/container-registries/azure-container-services |
| O-205 | Feeds | Google Container Registry | GCR guide | https://octopus.com/docs/packaging-applications/package-repositories/guides/container-registries/google-container-registry |
| O-206 | Feeds | Cloudsmith | Multi-format Cloudsmith repositories | https://octopus.com/docs/packaging-applications/package-repositories/guides/cloudsmith-feed |
| O-207 | Releases | Releases | Snapshot of process, variables and packages for deployment | https://octopus.com/docs/releases |
| O-208 | Releases | Creating a release | Create a release from a project | https://octopus.com/docs/releases/creating-a-release |
| O-209 | Releases | Release versioning | Configure release number generation | https://octopus.com/docs/releases/release-versioning |
| O-210 | Releases | Release notes | Attach and template release notes | https://octopus.com/docs/releases/release-notes |
| O-211 | Releases | Deployment changes | Show commits/work items changed between deployments | https://octopus.com/docs/releases/deployment-changes |
| O-212 | Releases | Environment timeline | Timeline of deployments to an environment | https://octopus.com/docs/releases/environment-timeline |
| O-213 | Releases | Prevent release progression | Block a release from being promoted ("do not promote") | https://octopus.com/docs/releases/prevent-release-progression |
| O-214 | Releases | Deleting releases | Delete releases | https://octopus.com/docs/releases/deleting-releases |
| O-215 | Releases | Guided failures | Pause on failure and let a user retry, skip, ignore or abort | https://octopus.com/docs/releases/guided-failures |
| O-216 | Releases | Manually fail a task | Fail a running task manually | https://octopus.com/docs/releases/manually-fail-a-task |
| O-217 | Releases | Bulk deployment creation | Create many deployments at once | https://octopus.com/docs/deployments/bulk-deployment-creation |
| O-218 | Lifecycles | Lifecycles | Control promotion order across environments | https://octopus.com/docs/releases/lifecycles |
| O-219 | Lifecycles | Phases | Ordered stages containing environments | https://octopus.com/docs/releases/lifecycles |
| O-220 | Lifecycles | Optional phases | Phases releases may skip | https://octopus.com/docs/releases/lifecycles |
| O-221 | Lifecycles | Minimum environments to progress | Require all or a minimum count of environments before progressing | https://octopus.com/docs/releases/lifecycles |
| O-222 | Lifecycles | Automatic deployment on phase entry | Auto-deploy environments when a release enters a phase | https://octopus.com/docs/releases/lifecycles |
| O-223 | Lifecycles | Priority phases | Deployments in a phase created as priority tasks (Enterprise) | https://octopus.com/docs/releases/lifecycles |
| O-224 | Lifecycles | Default lifecycle | Implicit lifecycle derived from environment order | https://octopus.com/docs/releases/lifecycles |
| O-225 | Lifecycles | Lifecycle/phase retention | Retention policy set per lifecycle or overridden per phase | https://octopus.com/docs/releases/lifecycles |
| O-226 | Channels | Channels | Release streams with own lifecycle and rules | https://octopus.com/docs/releases/channels |
| O-227 | Channels | Package version rules | Restrict package versions per channel (SemVer/NuGet/Maven ranges) | https://octopus.com/docs/releases/channels |
| O-228 | Channels | Pre-release tag filtering | Regex filter on pre-release tags | https://octopus.com/docs/releases/channels |
| O-229 | Channels | Most-recently-published ordering | Rank non-SemVer versions by publish date | https://octopus.com/docs/releases/channels |
| O-230 | Channels | Git protection rules | Restrict branches/tags for external repos and the project repo | https://octopus.com/docs/releases/channels |
| O-231 | Channels | Channel custom fields | Require up to 10 extra values when creating releases | https://octopus.com/docs/releases/channels |
| O-232 | Channels | Channel tenant restriction | Limit which tenants a channel's releases reach | https://octopus.com/docs/releases/channels |
| O-233 | Channels | Ignore channel rules setting | Allow bypassing channel rules on release creation | https://octopus.com/docs/releases/channels |
| O-234 | Channels | Discrete channel releases | Treat each channel's releases independently on dashboards and retention | https://octopus.com/docs/releases/channels |
| O-235 | Channels | Ephemeral environment channel | Channel deploying to auto-provisioned ephemeral environments | https://octopus.com/docs/releases/channels |
| O-236 | Issue trackers | Issue tracker integration | Link work items to releases | https://octopus.com/docs/releases/issue-tracking |
| O-237 | Issue trackers | Jira issue tracking | Jira Cloud/Server work items + deployment status | https://octopus.com/docs/releases/issue-tracking/jira |
| O-238 | Issue trackers | GitHub issue tracking | GitHub issues linked to releases | https://octopus.com/docs/releases/issue-tracking/github |
| O-239 | Issue trackers | Azure DevOps work items | Azure DevOps work item linking | https://octopus.com/docs/releases/issue-tracking/azure-devops |
| O-240 | Variables | Project variables | Named values with scoping per environment etc. | https://octopus.com/docs/projects/variables |
| O-241 | Variables | Variable substitution syntax | #{...} binding syntax incl. conditionals/loops | https://octopus.com/docs/projects/variables/variable-substitutions |
| O-242 | Variables | Variable filters | Filters transforming values in substitution | https://octopus.com/docs/projects/variables/variable-filters |
| O-243 | Variables | System variables | Octopus-provided built-in variables | https://octopus.com/docs/projects/variables/system-variables |
| O-244 | Variables | Output variables | Pass values between steps | https://octopus.com/docs/projects/variables/output-variables |
| O-245 | Variables | Prompted variables | Prompt user for values at deploy time | https://octopus.com/docs/projects/variables/prompted-variables |
| O-246 | Variables | Sensitive variables | Encrypted, masked secret values | https://octopus.com/docs/projects/variables/sensitive-variables |
| O-247 | Variables | Worker pool variables | Choose worker pool via variable | https://octopus.com/docs/projects/variables/worker-pool-variables |
| O-248 | Variables | Cloud account variables | AWS/Azure/GCP/username-password account variables | https://octopus.com/docs/projects/variables/aws-account-variables |
| O-249 | Variables | Tenant variables (variable type) | Per-tenant variable values referenced from projects | https://octopus.com/docs/projects/variables/tenant-variables |
| O-250 | Variables | Variable sets (library) | Share variables across projects | https://octopus.com/docs/projects/variables/library-variable-sets |
| O-251 | Variables | Security and unscoped variables | Permission behavior for unscoped variables | https://octopus.com/docs/security/users-and-teams/security-and-un-scoped-variables |
| O-252 | Triggers | Project triggers | Automate releases/deployments | https://octopus.com/docs/projects/project-triggers |
| O-253 | Triggers | Deployment target triggers | Auto-deploy to new/changed targets | https://octopus.com/docs/projects/project-triggers/deployment-target-triggers |
| O-254 | Triggers | Scheduled deployment triggers | Deploy on a schedule | https://octopus.com/docs/projects/project-triggers/scheduled-deployment-trigger |
| O-255 | Triggers | External feed triggers | Create releases when new packages/images appear in external feeds | https://octopus.com/docs/projects/project-triggers/external-feed-triggers |
| O-256 | Triggers | Built-in package repository triggers | Create releases on push to built-in feed | https://octopus.com/docs/projects/project-triggers/built-in-package-repository-triggers |
| O-257 | Triggers | Git repository triggers | Create releases on Git commits | https://octopus.com/docs/projects/project-triggers/git-triggers |
| O-258 | Config as Code | Configuration as Code | Store process/variables in Git (OCL) | https://octopus.com/docs/projects/version-control |
| O-259 | Config as Code | Converting projects to Git | Convert database projects to version-controlled | https://octopus.com/docs/projects/version-control/converting |
| O-260 | Config as Code | Migrating variables to Git | Move variables into Git | https://octopus.com/docs/projects/version-control/converting/migrating-variables |
| O-261 | Config as Code | Editing with branches | Edit, commit and branch from the UI | https://octopus.com/docs/projects/version-control/editing-a-project-with-version-control-enabled |
| O-262 | Config as Code | GitHub integration (App) | Connect via the Octopus GitHub App | https://octopus.com/docs/projects/version-control/github |
| O-263 | Config as Code | Releases from branches | Create/deploy releases from a branch/commit | https://octopus.com/docs/projects/version-control/creating-and-deploying-releases-version-controlled-project |
| O-264 | Config as Code | Moving version control | Move a project to another repo | https://octopus.com/docs/projects/version-control/moving-version-control |
| O-265 | Config as Code | OCL format | Octopus Configuration Language syntax | https://octopus.com/docs/projects/version-control/ocl-file-format |
| O-266 | Config as Code | Config-as-code runbooks | Runbooks stored in Git | https://octopus.com/docs/runbooks/config-as-code-runbooks |
| O-267 | Config as Code | Git credentials | Stored Git credentials | https://octopus.com/docs/infrastructure/git-credentials |
| O-268 | Config as Code | SSH known hosts | Known hosts for Git over SSH | https://octopus.com/docs/infrastructure/git-credentials/ssh-known-hosts |
| O-269 | Runbooks | Runbooks | Automate operations tasks with the same tooling | https://octopus.com/docs/runbooks |
| O-270 | Runbooks | Running a runbook | Execute a runbook against environments/tenants | https://octopus.com/docs/runbooks/running-a-runbook |
| O-271 | Runbooks | Runbook permissions | Scope who can run runbooks where | https://octopus.com/docs/runbooks/runbook-permissions |
| O-272 | Runbooks | Runbook variables | Variables for runbooks | https://octopus.com/docs/runbooks/runbook-variables |
| O-273 | Runbooks | Runbook publishing / snapshots | Publish snapshots of runbooks | https://octopus.com/docs/runbooks/runbook-publishing |
| O-274 | Runbooks | Scheduled runbook triggers | Run runbooks on a schedule | https://octopus.com/docs/runbooks/scheduled-runbook-trigger |
| O-275 | Runbooks | Webhook runbook triggers | Run runbooks via webhook | https://octopus.com/docs/runbooks/webhook-runbook-trigger |
| O-276 | Runbooks | Runbook examples library | Routine/emergency/DB/cloud runbook examples | https://octopus.com/docs/runbooks/runbook-examples |
| O-277 | Runbooks | Runbook retention | Retention policy for runbook runs | https://octopus.com/docs/administration/retention-policies/retention-policies-runbook |
| O-278 | Approvals & ITSM | Approvals overview | Gating deployments on approvals | https://octopus.com/docs/approvals |
| O-279 | Approvals & ITSM | Octopus Approvals (built-in) | Built-in change requests OCT-n, min approvals, change windows (Public Preview) | https://octopus.com/docs/approvals/octopus-approvals |
| O-280 | Approvals & ITSM | ServiceNow integration | Link/auto-create change requests, honor change windows (Enterprise) | https://octopus.com/docs/approvals/servicenow |
| O-281 | Approvals & ITSM | Jira Service Management integration | Auto-create change requests, pause for approval (EAP) | https://octopus.com/docs/approvals/jira-service-management |
| O-282 | Patterns | Rolling deployments | Deploy across targets in batches | https://octopus.com/docs/deployments/patterns/rolling-deployments-with-octopus |
| O-283 | Patterns | Blue-green deployments | Blue/green using environments | https://octopus.com/docs/deployments/patterns/blue-green-deployments-with-octopus |
| O-284 | Patterns | Canary deployments | Canary pattern | https://octopus.com/docs/deployments/patterns/canary-deployments-with-octopus |
| O-285 | Patterns | Rollbacks | Rollback patterns | https://octopus.com/docs/deployments/patterns/rollbacks |
| O-286 | Patterns | Multi-region deployments | Multi-region pattern | https://octopus.com/docs/deployments/patterns/multi-region-deployment-pattern |
| O-287 | Patterns | Elastic/transient environments | Deploy to transient targets and keep them up to date | https://octopus.com/docs/deployments/patterns/elastic-and-transient-environments |
| O-288 | Patterns | Transferring packages before deploy | Pre-stage packages | https://octopus.com/docs/deployments/patterns/transferring-packages-before-deployment |
| O-289 | Freezes | Deployment freezes | Block deployments during defined windows | https://octopus.com/docs/deployments/deployment-freezes |
| O-290 | Freezes | Project deployment freezes | Project-scoped freezes | https://octopus.com/docs/deployments/deployment-freezes/project-deployment-freezes |
| O-291 | Environments | Environments | Groups of targets representing stages | https://octopus.com/docs/infrastructure/environments |
| O-292 | Environments | Environment recommendations | Guidance for environments | https://octopus.com/docs/infrastructure/environments/environment-recommendations |
| O-293 | Environments | Environment state | Track environment state | https://octopus.com/docs/infrastructure/environments/environment-state |
| O-294 | Environments | Ephemeral environments | Auto-provisioned short-lived environments | https://octopus.com/docs/infrastructure/ephemeral-environments |
| O-295 | Environments | Ephemeral environments (projects) | Project-level ephemeral environment usage | https://octopus.com/docs/projects/ephemeral-environments |
| O-296 | Infrastructure | Deployment targets | Machines/services deployed to | https://octopus.com/docs/infrastructure/deployment-targets |
| O-297 | Infrastructure | Target tags (roles) | Tag targets for step targeting | https://octopus.com/docs/infrastructure/deployment-targets/target-tags |
| O-298 | Infrastructure | Target counting | How targets count for licensing | https://octopus.com/docs/infrastructure/deployment-targets/how-octopus-counts-deployment-targets |
| O-299 | Infrastructure | Tentacle agent | Octopus agent on Windows/Linux | https://octopus.com/docs/infrastructure/deployment-targets/tentacle |
| O-300 | Infrastructure | Listening vs polling Tentacle | Tentacle communication modes | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/tentacle-communication |
| O-301 | Infrastructure | Linux Tentacle | Tentacle on Linux | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/linux |
| O-302 | Infrastructure | Windows Tentacle | Tentacle on Windows | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/windows |
| O-303 | Infrastructure | Tentacle in a container | Run Tentacle as a container | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/octopus-tentacle-container |
| O-304 | Infrastructure | Polling over port 443 | Polling Tentacles over standard HTTPS | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/polling-tentacles-over-port-443 |
| O-305 | Infrastructure | Polling over WebSockets | Polling Tentacles via WebSockets | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/windows/polling-tentacles-web-sockets |
| O-306 | Infrastructure | Clustered listening Tentacles | Tentacles on clustered hosts | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/windows/clustered-listening-tentacles |
| O-307 | Infrastructure | Automated Tentacle install | Script Tentacle installation | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/windows/automating-tentacle-installation |
| O-308 | Infrastructure | Azure VM Tentacle extension | Install Tentacle via Azure VM extension | https://octopus.com/docs/infrastructure/deployment-targets/tentacle/windows/azure-virtual-machines |
| O-309 | Infrastructure | SSH target | Agentless Linux target over SSH | https://octopus.com/docs/infrastructure/deployment-targets/linux/ssh-target |
| O-310 | Infrastructure | Sudo commands | Running with sudo on SSH targets | https://octopus.com/docs/infrastructure/deployment-targets/linux/sudo-commands |
| O-311 | Infrastructure | Offline package drop | Target writing deployment bundle for air-gapped installs | https://octopus.com/docs/infrastructure/deployment-targets/offline-package-drop |
| O-312 | Infrastructure | Cloud regions | Cloud region targets for multi-region scripts | https://octopus.com/docs/infrastructure/deployment-targets/cloud-regions |
| O-313 | Infrastructure | Cloud target discovery | Discover cloud targets via tags | https://octopus.com/docs/infrastructure/deployment-targets/cloud-target-discovery |
| O-314 | Infrastructure | Machine policies | Health checks, cleanup, Tentacle updates per policy | https://octopus.com/docs/infrastructure/deployment-targets/machine-policies |
| O-315 | Infrastructure | Proxy support | Proxy configuration for targets | https://octopus.com/docs/infrastructure/deployment-targets/proxy-support |
| O-316 | Infrastructure | Dynamic infrastructure | Create/remove targets and accounts from scripts | https://octopus.com/docs/infrastructure/deployment-targets/dynamic-infrastructure |
| O-317 | Infrastructure | Create Kubernetes target command | Script command to register K8s target | https://octopus.com/docs/infrastructure/deployment-targets/dynamic-infrastructure/kubernetes-target |
| O-318 | Infrastructure | New/Remove Octopus target commands | Generic target creation/removal commands | https://octopus.com/docs/infrastructure/deployment-targets/dynamic-infrastructure/new-octopustarget |
| O-319 | Infrastructure | Signing keys | Manage OIDC signing keys | https://octopus.com/docs/infrastructure/signing-keys |
| O-320 | Workers | Workers | Machines that run steps not on targets | https://octopus.com/docs/infrastructure/workers |
| O-321 | Workers | Built-in worker | Run on the Octopus Server itself | https://octopus.com/docs/infrastructure/workers/built-in-worker |
| O-322 | Workers | Kubernetes worker | Autoscaling workers in a cluster | https://octopus.com/docs/infrastructure/workers/kubernetes-worker |
| O-323 | Workers | Kubernetes worker scaling | Scaling behavior | https://octopus.com/docs/infrastructure/workers/kubernetes-worker/scaling-behaviour |
| O-324 | Workers | Worker pools | Groups of workers | https://octopus.com/docs/infrastructure/workers/worker-pools |
| O-325 | Workers | Dynamic worker pools | Octopus-managed on-demand workers | https://octopus.com/docs/infrastructure/workers/dynamic-worker-pools |
| O-326 | Workers | Worker tools/versioning/caching | Worker tools images and caching | https://octopus.com/docs/infrastructure/workers/worker-tools-versioning-and-caching |
| O-327 | Accounts | Accounts | Stored credentials for cloud/services | https://octopus.com/docs/infrastructure/accounts |
| O-328 | Accounts | Azure accounts | Service principal/OIDC Azure accounts | https://octopus.com/docs/infrastructure/accounts/azure |
| O-329 | Accounts | AWS accounts | AWS key/role/OIDC accounts | https://octopus.com/docs/infrastructure/accounts/aws |
| O-330 | Accounts | Google Cloud accounts | GCP accounts | https://octopus.com/docs/infrastructure/accounts/google-cloud |
| O-331 | Accounts | SSH key pair account | SSH key credentials | https://octopus.com/docs/infrastructure/accounts/ssh-key-pair |
| O-332 | Accounts | Token account | Bearer token credentials | https://octopus.com/docs/infrastructure/accounts/tokens |
| O-333 | Accounts | Username/password account | Basic credentials | https://octopus.com/docs/infrastructure/accounts/username-and-password |
| O-334 | Accounts | OpenID Connect accounts | Keyless OIDC federation to clouds | https://octopus.com/docs/infrastructure/accounts/openid-connect |
| O-335 | Tenants | Tenants | Deploy one project to many customers/instances | https://octopus.com/docs/tenants |
| O-336 | Tenants | Tenant types | Ways to model tenants | https://octopus.com/docs/tenants/tenant-types |
| O-337 | Tenants | Tenanted deployments | Enable tenanted deployments on projects | https://octopus.com/docs/tenants/tenant-creation/tenanted-deployments |
| O-338 | Tenants | Connecting projects | Connect tenants to projects/environments | https://octopus.com/docs/tenants/tenant-creation/connecting-projects |
| O-339 | Tenants | Tenant variables | Per-tenant values not snapshotted in releases | https://octopus.com/docs/tenants/tenant-variables |
| O-340 | Tenants | Tag sets | Organize tenant tags | https://octopus.com/docs/tenants/tag-sets |
| O-341 | Tenants | Tenant tags | Classify tenants | https://octopus.com/docs/tenants/tenant-tags |
| O-342 | Tenants | Tenant infrastructure | Shared or dedicated infrastructure per tenant | https://octopus.com/docs/tenants/tenant-infrastructure |
| O-343 | Tenants | Tenant lifecycles | Tenant-aware promotion | https://octopus.com/docs/tenants/tenant-lifecycles |
| O-344 | Tenants | Tenant roles and security | Scope team access to tenants | https://octopus.com/docs/tenants/tenant-roles-and-security |
| O-345 | Tenants | Tenants sharing targets | Concurrency tags for shared machines | https://octopus.com/docs/tenants/guides/tenants-sharing-machine-targets |
| O-346 | Platform Hub | Platform Hub | Central governance hub | https://octopus.com/docs/platform-hub |
| O-347 | Platform Hub | Templates | Reusable templates | https://octopus.com/docs/platform-hub/templates |
| O-348 | Platform Hub | Template parameters | Parameterize templates | https://octopus.com/docs/platform-hub/templates/parameters |
| O-349 | Platform Hub | Publishing and sharing templates | Version and share templates across spaces | https://octopus.com/docs/platform-hub/templates/publishing-and-sharing |
| O-350 | Platform Hub | Process templates | Reusable step sets shared across spaces | https://octopus.com/docs/platform-hub/templates/process-templates |
| O-351 | Platform Hub | Project templates | Locked project blueprints | https://octopus.com/docs/platform-hub/templates/project-templates |
| O-352 | Platform Hub | Project template slots | Customizable slots in project templates | https://octopus.com/docs/platform-hub/templates/project-templates/slots |
| O-353 | Platform Hub | Policies | Pre/post-deployment governance controls | https://octopus.com/docs/platform-hub/policies |
| O-354 | Platform Hub | Policy schema | Policy schema | https://octopus.com/docs/platform-hub/policies/schema |
| O-355 | Platform Hub | Compliance reports | Compliance reporting | https://octopus.com/docs/platform-hub/compliance-reports |
| O-356 | Feature flags | Feature flags | OpenFeature-based boolean flags | https://octopus.com/docs/feature-flags |
| O-357 | Feature flags | Targeting rules | Rules by tenant/tag/percentage | https://octopus.com/docs/feature-flags/rules |
| O-358 | Feature flags | Phased rollouts | Scheduled rule phases | https://octopus.com/docs/feature-flags/phased-rollouts |
| O-359 | Feature flags | Rollout groups | Manage rollout groups | https://octopus.com/docs/feature-flags/rollout-groups |
| O-360 | Feature flags | Evaluation preview | Preview flag evaluations | https://octopus.com/docs/feature-flags/previewing-evaluations |
| O-361 | Feature flags | OpenFeature providers | Language providers | https://octopus.com/docs/feature-flags/providers |
| O-362 | AI | Octopus AI | AI features overview incl. AI Assistant and llms.txt | https://octopus.com/docs/octopus-ai |
| O-363 | AI | Octopus MCP | MCP server for AI agents | https://octopus.com/docs/octopus-ai/mcp |
| O-364 | AI | Remote MCP | Hosted MCP with OAuth | https://octopus.com/docs/octopus-ai/mcp/remote |
| O-365 | AI | Remote MCP OAuth | Connect assistants with OAuth | https://octopus.com/docs/octopus-ai/mcp/remote/oauth |
| O-366 | AI | Local MCP server | Run MCP locally | https://octopus.com/docs/octopus-ai/mcp/local |
| O-367 | AI | Recovery Agent | AI analysis of deployment failures | https://octopus.com/docs/octopus-ai/recovery-agent |
| O-368 | AI | Claude Agent Step | Run Claude Code as a step (alpha) | https://octopus.com/docs/octopus-ai/claude-agent-step |
| O-369 | AI | Claude Agent Step tools | Extend allowed tools/MCP | https://octopus.com/docs/octopus-ai/claude-agent-step/tools |
| O-370 | AI | Restricting AI agents | Limit agent permissions | https://octopus.com/docs/octopus-ai/restricting-ai-agents |
| O-371 | Tasks | Tasks | Task queue for deployments/runbooks/system ops | https://octopus.com/docs/tasks |
| O-372 | Tasks | Prioritize tasks | Move tasks to front of the queue | https://octopus.com/docs/tasks/prioritize-tasks |
| O-373 | Tasks | Superseded tasks | Handling of superseded queued tasks | https://octopus.com/docs/tasks/superseded-tasks |
| O-374 | Tasks | Task log timestamps | Switch server/machine timestamps | https://octopus.com/docs/tasks/task-log-timestamps |
| O-375 | Insights | DevOps Insights | DORA metrics | https://octopus.com/docs/insights |
| O-376 | Insights | Metrics | Lead time, frequency, failure rate, MTTR | https://octopus.com/docs/insights/metrics |
| O-377 | Insights | Trend indicators | Metric trends | https://octopus.com/docs/insights/trend-indicators |
| O-378 | Insights | Project insights | Per-project DORA tab | https://octopus.com/docs/insights/project-insights |
| O-379 | Insights | Space-level insights | Cross-project reports (Enterprise) | https://octopus.com/docs/insights/space-level-insights |
| O-380 | Insights | Insights CSV download | Export insights | https://octopus.com/docs/insights/csv-download |
| O-381 | Insights | Insights API | Insights via API | https://octopus.com/docs/insights/api |
| O-382 | Administration | Spaces | Partitioned workspaces in one instance | https://octopus.com/docs/administration/spaces |
| O-383 | Administration | High availability | Multi-node Octopus Server | https://octopus.com/docs/administration/high-availability |
| O-384 | Administration | HA auto-scaling nodes | Auto-scale HA nodes | https://octopus.com/docs/administration/high-availability/auto-scaling-high-availability-nodes |
| O-385 | Administration | Backup and restore | Database backup/restore | https://octopus.com/docs/administration/data/backup-and-restore |
| O-386 | Administration | Sync multiple instances | Synchronize instances | https://octopus.com/docs/administration/sync-instances |
| O-387 | Administration | Maintenance mode | Put server in maintenance mode | https://octopus.com/docs/administration/managing-infrastructure/maintenance-mode |
| O-388 | Administration | Master key rotation | Rotate the master key | https://octopus.com/docs/administration/managing-infrastructure/rotate-master-key |
| O-389 | Administration | Rate limiting | API rate limiting | https://octopus.com/docs/administration/managing-infrastructure/rate-limiting |
| O-390 | Administration | Script console | Run ad-hoc scripts on targets | https://octopus.com/docs/administration/managing-infrastructure/script-console |
| O-391 | Administration | Subscriptions | Event notifications by email/webhook | https://octopus.com/docs/administration/managing-infrastructure/subscriptions |
| O-392 | Administration | Subscription webhooks | Webhook notifications | https://octopus.com/docs/administration/managing-infrastructure/subscriptions/webhook-slack |
| O-393 | Administration | Slack integration | Slack integration | https://octopus.com/docs/administration/managing-infrastructure/slack-integration |
| O-394 | Administration | Microsoft Teams integration | Teams integration | https://octopus.com/docs/administration/managing-infrastructure/microsoft-teams-integration |
| O-395 | Administration | Service watchdog | Restart stopped services | https://octopus.com/docs/administration/managing-infrastructure/service-watchdog |
| O-396 | Administration | Retention policies | Cleanup policies | https://octopus.com/docs/administration/retention-policies |
| O-397 | Administration | Built-in feed retention | Package retention | https://octopus.com/docs/administration/retention-policies/retention-policies-built-in-feed |
| O-398 | Administration | Reporting | Deployment reporting via SQL/Excel | https://octopus.com/docs/administration/reporting |
| O-399 | Administration | Octopus.Server.exe CLI | Server admin command line | https://octopus.com/docs/administration/octopus.server.exe-command-line |
| O-400 | Administration | Tentacle.exe CLI | Tentacle command line | https://octopus.com/docs/administration/tentacle.exe-command-line |
| O-401 | Administration | Calamari | Open-source deployment execution engine | https://octopus.com/docs/administration/calamari |
| O-402 | Administration | Migrator CLI | Export/import data | https://octopus.com/docs/administration/octopus.migrator.exe-command-line |
| O-403 | Administration | Upgrading Octopus | Upgrade guidance incl. automation | https://octopus.com/docs/administration/upgrading |
| O-404 | Administration | Private cloud migration | Migrate to private cloud | https://octopus.com/docs/administration/private-cloud-migration |
| O-405 | Security | Users and teams | Team-based access | https://octopus.com/docs/security/users-and-teams |
| O-406 | Security | User roles | Roles bundling permissions | https://octopus.com/docs/security/users-and-teams/user-roles |
| O-407 | Security | System and space permissions | Permission model | https://octopus.com/docs/security/users-and-teams/system-and-space-permissions |
| O-408 | Security | Default role permissions | Built-in role defaults | https://octopus.com/docs/security/users-and-teams/default-permissions |
| O-409 | Security | Service accounts | Non-human accounts with API keys | https://octopus.com/docs/security/users-and-teams/service-accounts |
| O-410 | Security | External groups and roles | Map IdP groups to teams | https://octopus.com/docs/security/users-and-teams/external-groups-and-roles |
| O-411 | Security | Auditing | Audit log of changes | https://octopus.com/docs/security/users-and-teams/auditing |
| O-412 | Security | Audit stream | Stream audit events to SIEMs | https://octopus.com/docs/security/users-and-teams/auditing/audit-stream |
| O-413 | Security | Session timeouts/invalidation | Configurable session timeouts | https://octopus.com/docs/security/users-and-teams/timeouts-and-invalidation |
| O-414 | Security | Data encryption | Encryption of sensitive data | https://octopus.com/docs/security/data-encryption |
| O-415 | Security | Hardening Octopus | Hardening guidance | https://octopus.com/docs/security/hardening-octopus |
| O-416 | Security | HTTPS / Let's Encrypt | Expose portal over HTTPS with Let's Encrypt | https://octopus.com/docs/security/exposing-octopus/lets-encrypt-integration |
| O-417 | Security | HTTP security headers | Configure security headers | https://octopus.com/docs/security/http-security-headers |
| O-418 | Security | Tentacle communication security | TLS/certificate trust between server and Tentacle | https://octopus.com/docs/security/octopus-tentacle-communication |
| O-419 | Security | FIPS | FIPS compliance | https://octopus.com/docs/security/fips-and-octopus-deploy |
| O-420 | Security | PCI compliance | PCI guidance | https://octopus.com/docs/security/pci-compliance-and-octopus-deploy |
| O-421 | SSO | Authentication providers | Pluggable auth providers | https://octopus.com/docs/security/authentication |
| O-422 | SSO | OpenID Connect auth | Generic OIDC (ADFS, Authentik, Keycloak, Ping...) | https://octopus.com/docs/security/authentication/oidc-authentication |
| O-423 | SSO | Username/password | Built-in auth | https://octopus.com/docs/security/authentication/username-password |
| O-424 | SSO | Active Directory | AD auth | https://octopus.com/docs/security/authentication/active-directory |
| O-425 | SSO | Microsoft Entra ID | Entra ID auth | https://octopus.com/docs/security/authentication/azure-ad-authentication |
| O-426 | SSO | Google Workspace | Google auth | https://octopus.com/docs/security/authentication/googleapps-authentication |
| O-427 | SSO | LDAP | LDAP auth | https://octopus.com/docs/security/authentication/ldap |
| O-428 | SSO | Okta | Okta auth | https://octopus.com/docs/security/authentication/okta-authentication |
| O-429 | SSO | Octopus ID | Octopus ID auth (Cloud) | https://octopus.com/docs/security/authentication/octopusid-authentication |
| O-430 | SSO | Guest login | Read-only guest | https://octopus.com/docs/security/authentication/guest-login |
| O-431 | SSO | SCIM | User provisioning via SCIM | https://octopus.com/docs/security/authentication/scim |
| O-432 | SSO | Automatic user creation | Create users on first login | https://octopus.com/docs/security/authentication/auto-user-creation |
| O-433 | Cloud | Octopus Cloud | Hosted SaaS Octopus | https://octopus.com/docs/octopus-cloud |
| O-434 | Cloud | Migrating to Cloud | Server-to-Cloud migration | https://octopus.com/docs/octopus-cloud/migrations |
| O-435 | Cloud | Static IP | Static outbound IPs | https://octopus.com/docs/octopus-cloud/static-ip |
| O-436 | Cloud | Cloud dynamic workers | Hosted dynamic workers | https://octopus.com/docs/octopus-cloud/dynamic-worker |
| O-437 | Cloud | Task cap | Concurrent task limit | https://octopus.com/docs/octopus-cloud/task-cap |
| O-438 | Cloud | Inbound Azure Private Link | Private inbound connectivity | https://octopus.com/docs/octopus-cloud/inbound-private-links |
| O-439 | Cloud | Outbound Azure Private Link | Private outbound connectivity | https://octopus.com/docs/octopus-cloud/outbound-private-links |
| O-440 | Cloud | Connection Agent | Agent for private network access | https://octopus.com/docs/octopus-cloud/connection-agent |
| O-441 | Cloud | IP allow list | Restrict instance access by IP | https://octopus.com/docs/octopus-cloud/ip-address-allow-list |
| O-442 | Cloud | Uptime SLO | Service uptime objective | https://octopus.com/docs/octopus-cloud/uptime-slo |
| O-443 | Cloud | Maintenance windows | Scheduled maintenance windows | https://octopus.com/docs/octopus-cloud/maintenance-window |
| O-444 | Cloud | Disaster recovery | Cloud DR | https://octopus.com/docs/octopus-cloud/disaster-recovery |
| O-445 | Cloud | Self-hosted Octopus Server | Install Octopus Server | https://octopus.com/docs/installation |
| O-446 | API & tooling | Octopus CLI | Go-based CLI over REST API | https://octopus.com/docs/cli |
| O-447 | API & tooling | CLI raw API | octopus api raw GET | https://octopus.com/docs/cli/octopus-api |
| O-448 | API & tooling | CLI release commands | Create/deploy/promote releases | https://octopus.com/docs/cli/octopus-release |
| O-449 | API & tooling | CLI runbook commands | Run/snapshot runbooks | https://octopus.com/docs/cli/octopus-runbook |
| O-450 | API & tooling | CLI build-information | Push build information | https://octopus.com/docs/cli/octopus-build-information |
| O-451 | API & tooling | CLI ephemeral environments | Manage ephemeral environments | https://octopus.com/docs/cli/octopus-ephemeral-environment |
| O-452 | API & tooling | REST API | Octopus REST API | https://octopus.com/docs/octopus-rest-api |
| O-453 | API & tooling | Terraform provider | Manage Octopus config as Terraform (GitHub repo) | https://github.com/OctopusDeploy/terraform-provider-octopusdeploy |
| O-454 | API & tooling | GitHub organizations | Open-source repos (Calamari, Halibut, samples, labs) | https://octopus.com/docs/github |

## Row counts by area

| Area | Rows |
|---|---|
| Projects | 12 |
| Deployment process | 16 |
| Step templates | 11 |
| Configuration features | 10 |
| Scripts | 18 |
| Kubernetes | 30 |
| Argo CD | 17 |
| Cloud: AWS | 8 |
| Cloud: Azure | 11 |
| Cloud: GCP | 1 |
| IaC | 5 |
| Platforms | 10 |
| Databases | 7 |
| Git | 1 |
| Certificates | 11 |
| Packages | 7 |
| Packaging | 5 |
| Build servers | 11 |
| Feeds | 15 |
| Releases | 11 |
| Lifecycles | 8 |
| Channels | 10 |
| Issue trackers | 4 |
| Variables | 12 |
| Triggers | 6 |
| Config as Code | 11 |
| Runbooks | 9 |
| Approvals & ITSM | 4 |
| Patterns | 7 |
| Freezes | 2 |
| Environments | 5 |
| Infrastructure | 24 |
| Workers | 7 |
| Accounts | 8 |
| Tenants | 11 |
| Platform Hub | 10 |
| Feature flags | 6 |
| AI | 9 |
| Tasks | 4 |
| Insights | 7 |
| Administration | 23 |
| Security | 16 |
| SSO | 12 |
| Cloud | 13 |
| API & tooling | 9 |
| **Total** | **454** |

## Pages that could not be fetched / gaps

- The session-wide WebFetch budget (100/hour, shared by all agents) ran out after the section index pages. These pages were then not fetched: https://octopus.com/docs/api (the REST API index; /docs/octopus-rest-api only redirects there), https://octopus.com/docs/deployments/custom-scripts (script language list), https://octopus.com/docs/projects/variables (scoping/precedence detail), https://octopus.com/docs/deployments/deployment-freezes (freeze scoping/recurrence detail).
- Not verified in this pass, so no rows were added: the exact script languages (Bash/PowerShell/Python/C#/F#), the variable scoping dimensions and precedence, tenant common/project variable templates, the details of the Octopus AI Assistant (only mentioned on the Octopus AI overview), the Terraform provider docs on octopus.com, the API key/Swagger pages, Octopus Server installation sub-pages (Linux/Docker/HA install), and the product/pricing pages (edition gating beyond the Enterprise notes on lifecycle priority, ServiceNow and space-level Insights).
- Many rows use the section navigation title plus the overview summary; an individual child page's full body was not read unless the area overview summarized it (lifecycles, channels, step conditions, approvals, insights, feature flags, Platform Hub, Argo CD, AI, Cloud, tenants).
