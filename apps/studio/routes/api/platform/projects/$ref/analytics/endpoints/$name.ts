import assert from 'node:assert'
import { createFileRoute } from '@tanstack/react-router'
import { NextApiRequest, NextApiResponse } from 'next'

import { toWebHandler } from '@/compat/next/api'
import { apiWrapper } from '@/lib/api/apiWrapper'
import { analyticsConfigured, retrieveAnalyticsData } from '@/lib/api/self-hosted/logs'
import { retrieveServiceHealth } from '@/lib/api/self-hosted/service-health'

const nextHandler = (req: NextApiRequest, res: NextApiResponse) => apiWrapper(req, res, handler)

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const { method } = req

  switch (method) {
    case 'GET':
    case 'POST':
      const { name, ref, ...queryToForward } = req.query
      const params = req.method === 'GET' ? queryToForward : req.body

      assert(typeof ref === 'string', 'Invalid or missing ref parameter')
      assert(typeof name === 'string', 'Invalid or missing name parameter')

      // `service-health` only exists on the platform; self-hosted builds it from the logs.
      // Without log analytics (a zone with no Logflare) there is nothing to build it from:
      // say so, and the Observability overview shows it as not available.
      if (name === 'service-health' && !analyticsConfigured()) {
        return res.status(200).json({ result: [], unavailable: true })
      }

      const { data, error } =
        name === 'service-health'
          ? await retrieveServiceHealth({ params, projectRef: ref })
          : await retrieveAnalyticsData({ name, params, projectRef: ref })

      if (data) {
        return res.status(200).json(data)
      } else {
        return res.status(500).json({ error: { message: error.message } })
      }
    default:
      res.setHeader('Allow', ['GET', 'POST'])
      res.status(405).json({ data: null, error: { message: `Method ${method} Not Allowed` } })
  }
}

const webHandler = toWebHandler(nextHandler)

export const Route = createFileRoute('/api/platform/projects/$ref/analytics/endpoints/$name')({
  server: { handlers: { GET: webHandler, POST: webHandler } },
})
