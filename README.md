# Peopleboard Employee Management System

A production-style employee directory with a React/Vite frontend, Express REST API, and PostgreSQL database. The application supports employee CRUD, search, filtering, pagination, dashboard metrics, validation, secure headers, rate limiting, structured error responses, and Docker deployment.

## Architecture

`Browser -> Nginx frontend -> Express API -> PostgreSQL on Amazon RDS`

Docker Compose runs the frontend and backend in separate containers. Nginx serves the React build and forwards `/api` to the backend over the private Compose network. Only the frontend publishes a host port.

## Stack

- Frontend: React 18, Vite, React Router, Axios, Lucide
- Backend: Node.js 22, Express, pg, express-validator, Helmet, CORS, rate limiting, Morgan
- Database: PostgreSQL 14+ / Amazon RDS for PostgreSQL
- Operations: Docker, Docker Compose, Nginx

## Project structure

```text
employee-management-application-docker/
  .github/workflows/deploy.yml
  k8s/{backend,frontend}-{deployment,service}.yaml
  frontend/src/{components,pages,services}/
  backend/src/{config,controllers,db,middleware,routes,services,validators}/
  database/{schema.sql,auth.sql,seed.sql}
  docker-compose.yml
  .env.example
```

## Deploy to Amazon EKS

[The workflow](.github/workflows/deploy.yml) runs on pushes to `main` and manual runs from `main`. It uses one job and queues deployments so two runs cannot change the cluster at the same time. A successful run can start billable Auto Mode nodes. Configuring `FRONTEND_IPV4` also enables a billable Network Load Balancer (NLB).

```text
Browser -> AWS NLB :80 -> frontend Service :80 -> Nginx pods
                                                    |
                                                  /api
                                                    v
                             backend Service :5000 -> Express pods -> RDS PostgreSQL :5432
```

React calls the same origin at `/api`. [Nginx](frontend/nginx.conf) resolves `backend` inside the `default` namespace. The browser only needs the frontend address. The backend Service is a ClusterIP. Only backend pods receive the database and JWT settings. Compose and EKS use the existing external database. Neither starts PostgreSQL, migrates data or inserts sample records.

### 1. Check AWS before the first deployment

The following values came from read-only checks in the target account. Recheck them before deploying.

| Check | Observed state and next step |
| --- | --- |
| AWS | Account `359013544800` in `eu-north-1`. Verify your identity below. |
| ECR | One existing private repository, `employee-ecr`, with mutable tags. The workflow uses `frontend-<full SHA>` and `backend-<full SHA>`. It does not create repositories. Keep both tags for each release. |
| EKS | `employee-management-app` was active on Kubernetes 1.37 with API access entries, Auto Mode compute and load balancing enabled. The namespace is `default`. |
| Compute | The `general-purpose` and `system` pools had zero nodes. Auto Mode can start nodes when pods are pending. Check capacity, quotas and node events on first use. The Auto Mode node role has `AmazonEC2ContainerRegistryPullOnly`. An actual image pull still needs testing. |
| Load balancer | None of the three VPC subnets had the public load balancer tag. Have the network owner verify Internet Gateway routes and tag eligible public subnets `kubernetes.io/role/elb=1`, preferably across two availability zones. Never label a private subnet public just to clear an error. See [AWS subnet tags](https://docs.aws.amazon.com/eks/latest/userguide/tag-subnets-auto.html) and [Auto Mode NLB settings](https://docs.aws.amazon.com/eks/latest/userguide/auto-configure-nlb.html). |
| EKS endpoint | Both public and private access were enabled. Public access allowed all IPv4 sources. The local identity reached EKS. GitHub runner connectivity and the deployment identity still need a real run. For a restricted endpoint use a runner with an allowed network path, such as a runner inside the VPC. |
| RDS | The matching PostgreSQL instance was available in the same VPC. Its security group allowed `0.0.0.0/0` on TCP 5432 and the instance was public. Restrict this before using real data. |

**Protect the database first.** Identify the security group used by the backend pod or node network interfaces. Allow that group to reach RDS on TCP 5432, retain a restricted administrative path if needed, test connectivity, then remove the broad inbound rule. Check other clients before changing shared rules. Prefer private RDS access. The workflow makes no VPC or database changes. See [RDS security groups](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.RDSSecurityGroups.html).

Run the following in Bash or AWS CloudShell. Use a separate kubeconfig file to avoid changing your existing cluster context. The installed Windows kubectl was 1.32, outside the supported range for this cluster. Use a [compatible client](https://docs.aws.amazon.com/eks/latest/userguide/create-kubeconfig.html) for manual operations. The runner downloads and checksum-verifies kubectl for the cluster minor version.

```bash
export AWS_REGION=eu-north-1
aws sts get-caller-identity --query Account
aws ecr describe-repositories --repository-names employee-ecr --query 'repositories[0].repositoryUri'
aws eks describe-cluster --name employee-management-app --query 'cluster.[status,version]'
export KUBECONFIG="$HOME/.kube/employee-management.kubeconfig"
aws eks update-kubeconfig --name employee-management-app --region "$AWS_REGION"
kubectl config current-context
kubectl get nodes
kubectl get nodepools.karpenter.sh
kubectl get services,deployments -n default
```

Confirm the target account, cluster and namespace before any changes. The names `frontend` and `backend` must be available or belong to this application. Use the following steps only after authorizing the relevant changes.

### 2. Give the deployment identity limited access

Use a dedicated IAM user for the requested GitHub access keys. The following policy covers the [ECR push operations](https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-push-iam.html), repository lookup and EKS discovery. Only the registry login token requires `Resource: "*"`. No AWS administrator, cluster creation, IAM management, RDS or load balancer permissions are needed by this user.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "ecr:GetAuthorizationToken",
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "ecr:DescribeRepositories",
        "ecr:BatchCheckLayerAvailability",
        "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload",
        "ecr:PutImage",
        "ecr:BatchGetImage"
      ],
      "Resource": "arn:aws:ecr:eu-north-1:359013544800:repository/employee-ecr"
    },
    {
      "Effect": "Allow",
      "Action": "eks:DescribeCluster",
      "Resource": "arn:aws:eks:eu-north-1:359013544800:cluster/employee-management-app"
    }
  ]
}
```

EKS authorizes Kubernetes operations separately. An existing cluster administrator should check **EKS → employee-management-app → Access** for the exact IAM principal. Reuse its [STANDARD access entry](https://docs.aws.amazon.com/eks/latest/userguide/creating-access-entries.html) or create one if absent. Include the Kubernetes group `employee-deployers`. Preserve unrelated group mappings. Do not give the pipeline permission to grant itself access.

Have the administrator review and apply this one-time Role and RoleBinding in the target cluster. Save the block outside `k8s/` as `employee-access.yaml` and run `kubectl apply -f employee-access.yaml` after authorization. Top-level creation cannot be restricted by resource name in [Kubernetes RBAC](https://kubernetes.io/docs/reference/access-authn-authz/rbac/). Keep unrelated sensitive workloads out of this namespace. The Secret uses [server-side apply](https://kubernetes.io/docs/reference/using-api/server-side-apply/) without granting read access to Secrets.

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: employee-deployer
  namespace: default
rules:
  - apiGroups: ["apps"]
    resources: ["deployments"]
    verbs: ["create"]
  - apiGroups: ["apps"]
    resources: ["deployments"]
    resourceNames: ["frontend", "backend"]
    verbs: ["get", "list", "watch", "patch"]
  - apiGroups: [""]
    resources: ["services", "secrets"]
    verbs: ["create"]
  - apiGroups: [""]
    resources: ["services"]
    resourceNames: ["frontend", "backend"]
    verbs: ["get", "list", "watch", "patch"]
  - apiGroups: [""]
    resources: ["secrets"]
    resourceNames: ["employee-backend"]
    verbs: ["patch"]
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["list"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: employee-deployer
  namespace: default
subjects:
  - kind: Group
    name: employee-deployers
    apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: Role
  name: employee-deployer
  apiGroup: rbac.authorization.k8s.io
```

Check access using the deployment identity, without copying credentials into the shell history. The local operator's permissions may differ from the runner's.

```bash
kubectl auth can-i patch deployments.apps/backend -n default
kubectl auth can-i create services -n default
kubectl auth can-i patch secrets/employee-backend -n default
kubectl auth can-i list pods -n default
```

For production, [GitHub OIDC](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws) can replace the two long-lived AWS secrets. Trust only the repository's `refs/heads/main` subject and the `sts.amazonaws.com` audience. Grant `id-token: write` to the job, configure `role-to-assume`, and map that role to the same EKS group. Rotate and retire the old keys after checking access.

### 3. Set the GitHub secrets and client address

Open **Repository → Settings → Secrets and variables → Actions → Secrets → New repository secret**. Use the exact names below. Enter raw values without the surrounding quotes from a dotenv file.

| Secret | Value |
| --- | --- |
| `AWS_ACCESS_KEY_ID` | Dedicated deployment user's access key ID |
| `AWS_SECRET_ACCESS_KEY` | Matching secret access key |
| `SNYK_TOKEN` | A Snyk account or service token with permission to test containers and create or update monitored projects. In Snyk, open account settings and copy the authentication token directly into GitHub. |
| `DB_HOST` | Existing RDS DNS endpoint without protocol or port |
| `DB_PORT` | PostgreSQL port, currently `5432` |
| `DB_NAME` | Existing PostgreSQL database name, distinct from the instance identifier |
| `DB_USER` | Application database role with access to the required tables and sequences |
| `DB_PASSWORD` | That role's database password |
| `JWT_SECRET` | A strong random signing key of at least 32 characters. Rotating it invalidates previous sessions. |

**For a public load balancer**, get the public IPv4 address from the computer and network where you will open the website. In PowerShell run `curl.exe -4 https://checkip.amazonaws.com`. In GitHub, open **Settings → Secrets and variables → Actions → Variables → New repository variable**. Enter `FRONTEND_IPV4` as the name and paste the single address as the value. An optional `/32` suffix is accepted. The workflow also accepts a repository secret of the same name. The variable takes precedence. Update it and run again if your public IP changes.

**Without an address**, both deployments and the private backend Service still run. The workflow warns and skips creating or updating the public frontend Service. Removing the setting does not revoke access through an existing load balancer. For local access, confirm that `kubectl config current-context` points to `employee-management-app`, run `kubectl port-forward -n default deployment/frontend 8080:80` with an authorized operator account, then open http://localhost:8080. Keep that terminal open.

The load balancer uses HTTP port 80 for initial testing. **Do not submit passwords or real employee data over HTTP.** Configure a domain, an ACM certificate and an HTTPS listener before real use. Restrict account registration because the current signup route is open to anyone who can reach the app.

Do not commit `.env`, a kubeconfig or a rendered Secret. The runner generates `employee-backend` from the six database and authentication values plus the public [regional RDS CA bundle](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html). It passes the Secret directly to kubectl and removes the temporary input files on exit. The EKS backend verifies the database certificate with `DB_SSL_CA`. The local configuration without a CA retains its earlier TLS behavior without server certificate verification. No frontend, CORS or AWS credentials are needed in the pods.

### 4. Review and release

1. Review the diff and protect `main`, especially workflow changes. A push to this branch can spend money. The workflow has read-only repository access and uses commit-pinned actions.
2. [GitHub Actions](.github/workflows/deploy.yml) builds both images and runs [Snyk Container](https://docs.snyk.io/developer-tools/snyk-cli/commands/container-test) on each local image with its Dockerfile. High or critical findings produce a warning and a reminder in the run summary. Deployment continues even when these findings are present.
3. [Snyk Container Monitor](https://docs.snyk.io/developer-tools/snyk-cli/commands/container-monitor) publishes both snapshots. Open **Snyk → Projects** in the token's default organization and look for `employee-frontend` and `employee-backend`. The dashboard can show lower severities too. If a scan cannot run or a snapshot cannot be published, the job stops before AWS authentication.
4. After both reports are published, the job checks the account and repository, authenticates to ECR, and pushes both SHA tags. The repository currently permits tag changes, so a rerun of the same SHA can replace its images. Record digests when exact release reproduction matters.
5. The runner connects to EKS, updates the backend Secret, and renders the SHA and run identifiers into the [manifests](k8s/). The backend Service must exist before Nginx starts. The job waits for both rollouts and verifies active pods are ready. When `FRONTEND_IPV4` is configured, it applies the restricted frontend Service and waits for its hostname. A manual rerun refreshes pods after secret rotation.

Review the intended files explicitly. The last command below triggers deployment. Run it only when ready and authorized.

```bash
git status --short
git add -- .github/workflows/deploy.yml k8s/ .gitignore README.md
git add -- frontend/.dockerignore frontend/Dockerfile frontend/package-lock.json
git add -- backend/.dockerignore backend/Dockerfile backend/package-lock.json
git add -- backend/src/app.js backend/src/config/env.js backend/src/db/database.js
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "Scan both images before deploying Peopleboard to EKS"
git push origin main
```

For a manual run, select **Actions → Build, scan and deploy to EKS → Run workflow → main**. The final summary shows either port-forward instructions or `http://<NLB-hostname>`. For a load balancer, check the home page and database readiness from the allowed client once DNS has propagated.

```bash
kubectl get svc frontend backend -n default
host=$(kubectl get svc frontend -n default -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')
echo "http://$host"
curl -fsS "http://$host/api/ready"
```

### 5. Troubleshoot and roll back

Run these inspection commands as an operator with read access. Keep credentials and Secret contents out of diagnostic output.

```bash
kubectl get pods -n default -l project=employee-management -o wide
kubectl rollout status deployment/backend -n default
kubectl rollout status deployment/frontend -n default
kubectl describe svc frontend -n default
kubectl get events -n default --sort-by=.metadata.creationTimestamp
kubectl logs -n default deployment/backend --tail=60
kubectl logs -n default deployment/frontend --tail=60
```

| Symptom | Check |
| --- | --- |
| Snyk warns about a vulnerability | Review the affected package in Snyk Projects. Upgrade the dependency or base image, rebuild and check the next report. |
| A Snyk step fails | Check the CLI logs, token validity, project permissions and Snyk connectivity. A failed scan or upload stops the release. |
| AWS access denied or Kubernetes forbidden | Check account, region, IAM policy, EKS access entry, group name and RoleBinding. An API timeout instead suggests the runner has no network path to EKS. |
| Pods pending or image pull errors | Check Auto Mode events, amd64 capacity, worker role, ECR tags, ECR endpoints and access to S3 for image layers. |
| Backend unready or frontend returns 502 | Check RDS DNS, TCP 5432, security groups, database permissions, Secret values and the `backend` Service. The readiness probe runs `SELECT 1`. It does not check the application tables. |
| Load balancer pending or unreachable | Inspect Service events, subnet tags, available addresses, Auto Mode permissions, NLB targets and the client IP allowlist. |

For a durable rollback, revert the faulty commit and send the revert through the same pipeline. For an emergency, an authorized operator can inspect revisions and roll back each affected Deployment to a known good revision. Replace the example revision numbers independently.

```bash
kubectl rollout history deployment/backend -n default
kubectl rollout history deployment/frontend -n default
kubectl rollout undo deployment/backend -n default --to-revision=2
kubectl rollout status deployment/backend -n default
kubectl rollout undo deployment/frontend -n default --to-revision=2
kubectl rollout status deployment/frontend -n default
```

A Deployment rollback does not undo changes to the database, Secret or Service. Restore compatible GitHub secrets separately and rerun a reviewed version. Avoid running an emergency rollback during an active pipeline deployment.

## Environment variables

If you already have a working root `.env`, keep it. For a fresh checkout, copy `.env.example` to `.env` in the project root and replace the placeholders with your own settings. Keep credentials out of Git and the frontend.

```env
DB_HOST=your-rds-endpoint.amazonaws.com
DB_PORT=5432
DB_NAME=employee_management
DB_USER=employee_app
DB_PASSWORD=replace-with-your-database-password
DB_SSL=true
JWT_SECRET=replace-with-a-long-random-secret
CORS_ORIGIN=http://localhost:5173
FRONTEND_BIND=127.0.0.1
FRONTEND_PORT=5173
```

Compose runs the API in production mode. Use a random `JWT_SECRET` of at least 32 characters. Keep `DB_SSL=true` for RDS.

## Run with Docker

Start Docker Desktop or Docker Engine with Compose. Run these commands from the project root.

```bash
docker compose up --build -d --wait
docker compose ps
```

Open [Peopleboard](http://localhost:5173). Check [database readiness](http://localhost:5173/api/ready) for `{"status":"ready"}`. The containers install their own dependencies, so you can skip host npm installation for Docker.

| Action | Command |
| --- | --- |
| View recent logs | `docker compose logs --tail=100 backend frontend` |
| Stop both containers | `docker compose stop` |
| Start stopped containers | `docker compose start` |
| Apply changes to code or configuration | `docker compose up --build -d --wait` |
| Remove the containers and project network | `docker compose down` |

The database stays on RDS when you stop or remove the containers. By default, only this computer can reach the frontend. For a server deployment, set `FRONTEND_BIND` to the intended host interface, adjust `FRONTEND_PORT`, and set `CORS_ORIGIN` to the browser origin.

## Server database setup (RDS)

Skip setup for an existing database with the `employees` and `users` tables. For a new PostgreSQL database, set the shell variables below to match the root `.env` and run the two schema files.

```bash
psql -h "$DB_HOST" -U "$DB_USER" -d "$DB_NAME" -f database/schema.sql
psql -h "$DB_HOST" -U "$DB_USER" -d "$DB_NAME" -f database/auth.sql
```

The schema files create tables and indexes in the selected database. Use `database/seed.sql` only if you want sample employees.

## Local development with Node.js

Requirements: Node.js 22+, npm, and access to PostgreSQL.

The API reads `.env` in the project root at startup. Keep real credentials out of `.env.example`. Restart the backend after editing `.env`.

For RDS, set `DB_HOST` to the RDS endpoint, `DB_NAME` to the PostgreSQL database name, and `DB_SSL=true`. Set `DB_USER` and `DB_PASSWORD` to the database role and password. Follow the RDS setup above to create any missing tables, then start the API and frontend below.

For local PostgreSQL, create a role and an `employee_management` database. Set the matching credentials in the root `.env` (`DB_HOST=localhost` and `DB_SSL=false` for a local server without SSL). Initialize the database:

```bash
psql -h localhost -U employee_app -d employee_management -f database/schema.sql
psql -h localhost -U employee_app -d employee_management -f database/auth.sql
psql -h localhost -U employee_app -d employee_management -f database/seed.sql
```

Stop the Compose stack first if it is using port 5173. To run with Node.js directly, open two terminals at the project root.

```bash
cd backend
npm ci
npm run dev
```

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173/api/ready to check the database connection through the Vite proxy. A working connection returns `{"status":"ready"}`. The separate `/api/health` endpoint only checks the API process. Open http://localhost:5173/signup to create an account.

## API documentation

Employee endpoints require the token from signup or login in the `Authorization: Bearer <token>` header. Use the frontend origin for API requests in Docker.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health check |
| GET | `/api/ready` | Database connection check |
| POST | `/api/auth/signup` | Create an account |
| POST | `/api/auth/login` | Sign in |
| GET | `/api/employees?page=1&limit=10&search=John&department=IT&status=Active` | List/search/filter employees |
| GET | `/api/employees/:id` | Read one employee |
| GET | `/api/employees/dashboard` | Dashboard summary and recent employees |
| POST | `/api/employees` | Create employee, returns 201 |
| PUT | `/api/employees/:id` | Update employee |
| DELETE | `/api/employees/:id` | Delete employee, returns 204 |

## AWS RDS guidance

Use a private RDS subnet where possible. The recommended flow is Internet -> application load balancer/application host -> backend container -> private RDS. Add an inbound security-group rule on the RDS security group for TCP 5432 with the backend host/container security group as the source. Do not allow `0.0.0.0/0` on port 5432. Enable RDS encryption, automated backups, TLS, and least-privilege database users. Set `DB_SSL=true`; the pool uses TLS with the RDS endpoint.

## Security and operations

Helmet, restricted CORS, request body limits, rate limiting, parameterized SQL, allowlisted sort fields, server-side validation, duplicate conflict handling, graceful pool shutdown, and production-safe error messages are included. Logs do not print credentials or request bodies.

## Testing and troubleshooting

```bash
cd backend
npm ci
npm test
```

The backend tests cover health, authentication, database errors, and configuration without requiring a live database. In Docker, check `GET /api/ready` to verify the database connection.

Common issues:

- If PostgreSQL refuses SSL, check `DB_HOST` in the root `.env`. Without a configured host, PostgreSQL defaults to localhost. Keep `DB_SSL=true` for RDS.
- If the backend logs PostgreSQL error `28P01`, verify the endpoint, database username, and database password in `.env`. These credentials are separate from the email and password on the signup form.
- If signup fails with `relation "users" does not exist` in the backend log, run `database/auth.sql` against the database selected by `DB_NAME`.
- `ECONNREFUSED`: verify RDS endpoint, port, security group, subnet routing, and `.env`.
- CORS errors: set `CORS_ORIGIN` to the exact frontend origin.
- Empty dashboard: run `database/seed.sql` after creating the table.
- Docker frontend API errors: use the same-origin `/api` route through Nginx and verify the backend container is healthy.
