import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { GenerateInvoiceInput, InvoiceDetail, InvoiceDto } from '@switchboard/shared';
import { api } from './client';
import { queryKeys } from './queryKeys';

export function useInvoices() {
  return useQuery({
    queryKey: queryKeys.invoices.list,
    queryFn: () => api.get<InvoiceDto[]>('/invoices'),
  });
}

export function useInvoice(id: string) {
  return useQuery({
    queryKey: queryKeys.invoices.detail(id),
    queryFn: () => api.get<InvoiceDetail>(`/invoices/${id}`),
    enabled: id !== '',
  });
}

export function useGenerateInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: GenerateInvoiceInput) =>
      api.post<InvoiceDetail>('/invoices/generate', input),
    onSuccess: (invoice) => {
      queryClient.setQueryData(queryKeys.invoices.detail(invoice.id), invoice);
      return queryClient.invalidateQueries({ queryKey: queryKeys.invoices.list });
    },
  });
}

export function useMarkInvoicePaid() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<InvoiceDto>(`/invoices/${id}/pay`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invoices.all }),
  });
}
