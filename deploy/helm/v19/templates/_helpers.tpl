{{- define "v19.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}{{ .Release.Name | trunc 63 | trimSuffix "-" }}{{- else -}}{{ printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" }}{{- end -}}
{{- end -}}

{{- define "v19.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{- define "v19.selector" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{/* registry/repository[:tag|@digest], with global.imageRegistry replacing the registry part. */}}
{{- define "v19.imageRef" -}}
{{- $repo := .repository -}}
{{- if .global.imageRegistry -}}
{{- $parts := splitList "/" $repo -}}
{{- if and (gt (len $parts) 1) (or (contains "." (first $parts)) (contains ":" (first $parts)) (eq (first $parts) "localhost")) -}}
{{- $repo = join "/" (rest $parts) -}}
{{- end -}}
{{- $repo = printf "%s/%s" (trimSuffix "/" .global.imageRegistry) $repo -}}
{{- end -}}
{{- if .digest -}}{{ printf "%s@%s" $repo .digest }}{{- else -}}{{ printf "%s:%s" $repo (toString .tag) }}{{- end -}}
{{- end -}}

{{- define "v19.appImage" -}}
{{- include "v19.imageRef" (dict "global" .Values.global "repository" .Values.image.repository "tag" (default .Chart.AppVersion .Values.image.tag) "digest" .Values.image.digest) -}}
{{- end -}}

{{- define "v19.postgresImage" -}}
{{- include "v19.imageRef" (dict "global" .global "repository" .image.repository "tag" .image.tag "digest" "") -}}
{{- end -}}

{{- define "v19.secretName" -}}
{{- default (printf "%s-secrets" (include "v19.fullname" .)) .Values.secrets.existingSecret -}}
{{- end -}}

{{- define "v19.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}{{ default (include "v19.fullname" .) .Values.serviceAccount.name }}{{- else -}}{{ default "default" .Values.serviceAccount.name }}{{- end -}}
{{- end -}}

{{- define "v19.backupClaim" -}}
{{- default (printf "%s-backups" (include "v19.fullname" .)) .Values.backup.persistence.existingClaim -}}
{{- end -}}

{{/* Restricted pod security: non-root, no privilege escalation, read-only root, no capabilities. */}}
{{/* On OpenShift the restricted-v2 SCC assigns the user and group from the namespace range, so the
     chart leaves them unset there (setting them would be refused). */}}
{{- define "v19.podSecurity" -}}
runAsNonRoot: true
{{- if not .openshift }}
runAsUser: {{ .uid }}
runAsGroup: {{ .uid }}
fsGroup: {{ .uid }}
{{- end }}
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{- define "v19.containerSecurity" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
{{- end -}}

{{- define "v19.imagePullSecrets" -}}
{{- with .Values.global.imagePullSecrets }}
imagePullSecrets:
{{ toYaml . }}
{{- end }}
{{- end -}}

{{/* Settings every V19 container shares (app, cron, migrate). */}}
{{- define "v19.commonEnv" -}}
- name: NODE_ENV
  value: production
- name: HOME
  value: /tmp
- name: NEXTAUTH_URL
  value: {{ required "app.publicUrl is required (the address people use to reach V19)" .Values.app.publicUrl | quote }}
- name: V19_VERSION
  value: {{ default .Chart.AppVersion .Values.image.tag | quote }}
{{- if .Values.egress.locked }}
- name: V19_EGRESS
  value: locked
- name: V19_EGRESS_ALLOW
  value: {{ join "," .Values.egress.allowedHosts | quote }}
{{- end }}
{{- if .Values.metrics.enabled }}
- name: V19_METRICS
  value: "on"
{{- end }}
{{- if .Values.postgresql.enabled }}
- name: NODE_EXTRA_CA_CERTS
  value: /etc/v19/db-ca/ca.crt
- name: V19_DATABASE_CA_FILE
  value: /etc/v19/db-ca/ca.crt
{{- end }}
{{- end -}}

{{- define "v19.dbCaVolume" -}}
{{- if .Values.postgresql.enabled }}
- name: db-ca
  secret:
    secretName: {{ include "v19.fullname" . }}-postgresql-tls
    items: [{ key: ca.crt, path: ca.crt }]
{{- end }}
{{- end -}}

{{- define "v19.dbCaMount" -}}
{{- if .Values.postgresql.enabled }}
- name: db-ca
  mountPath: /etc/v19/db-ca
  readOnly: true
{{- end }}
{{- end -}}
