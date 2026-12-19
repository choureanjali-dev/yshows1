# Y$hows: deploy guide

1. **Push to GitHub.** `git init && git add . && git commit -m "Y$hows" ` then push to a new repo (`.env` files are git-ignored).
2. **Backend + database (Render).** New > Blueprint > pick the repo. `render.yaml` creates the API and a Postgres database.
   Fill in: `CORS_ORIGINS` (your Vercel URL, set after step 3), `ADMIN_EMAIL` (your own email), and Razorpay test keys.
3. **Frontend (Vercel).** Import the repo, set Root Directory to `frontend`, add env `VITE_API_URL=https://<your-render-service>.onrender.com/api`, deploy.
   Then go back to Render and set `CORS_ORIGINS` to the Vercel URL and redeploy.
4. **Admin.** Register on the live site with the `ADMIN_EMAIL` address, then restart the Render service. That account becomes admin.
5. **Payments.** In Razorpay (test mode) add a webhook to `https://<render-url>/api/payments/webhook` for `payment.captured`; paste its secret into `RAZORPAY_WEBHOOK_SECRET`. Switch to live keys when ready.

## Local
    cd backend && python -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt && cp .env.example .env && uvicorn app.main:app --reload
    cd frontend && npm install && cp .env.example .env && npm run dev
