import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/supabase/require-admin'
import { createBoardProfileService, type BoardProfileRepository } from './profile-service'

function repository(): BoardProfileRepository {
  const db = createAdminClient()
  return {
    async save(adminId, candidate) {
      const { data, error } = await db.rpc('banca_dna_salvar_candidato', { p_administrador: adminId, p_perfil: candidate })
      if (error) throw new Error(`BANCA_DNA_SAVE_FAILED: ${error.message}`)
      return data
    },
    async list(status, page) {
      const from = (page - 1) * 100
      let query = db.from('banca_perfis').select('*')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + 99)
      query = status ? query.eq('status', status) : query.in('status', ['pending_review', 'approved', 'rejected'])
      const { data, error } = await query
      if (error) throw new Error(`BANCA_DNA_LIST_FAILED: ${error.message}`)
      return data
    },
    async get(id) {
      const { data, error } = await db.from('banca_perfis').select('*').eq('id', id).single()
      if (error) throw new Error(`BANCA_DNA_GET_FAILED: ${error.message}`)
      return data
    },
    async findApproved(scope) {
      const { data, error } = await db.from('banca_perfis').select('*')
        .eq('banca', scope.banca).eq('disciplina', scope.disciplina).eq('area_cargo', scope.area_cargo)
        .eq('status', 'approved').maybeSingle()
      if (error) throw new Error(`BANCA_DNA_APPROVED_LOOKUP_FAILED: ${error.message}`)
      return data
    },
    async audit(ids) {
      const { data, error } = await db.from('banca_perfil_auditoria').select('*').in('perfil_id', ids).order('id', { ascending: false })
      if (error) throw new Error(`BANCA_DNA_AUDIT_FAILED: ${error.message}`)
      return data
    },
    async review(adminId, id, decision, reason) {
      const { error } = await db.rpc('banca_dna_revisar', {
        p_administrador: adminId, p_id: id, p_decisao: decision, p_justificativa: reason,
      })
      if (error) throw new Error(`BANCA_DNA_REVIEW_FAILED: ${error.message}`)
    },
  }
}

export const boardProfileService = createBoardProfileService({ authorize: requireAdmin, repository })
