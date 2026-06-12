import { PaginationFilterDto } from 'src/common/dto/pagination-filter.dto';

// Live feed and "my streams" both paginate; no extra filters in v1
// (search/categories are a deferred roadmap item).
export class FilterStreamDto extends PaginationFilterDto {}
