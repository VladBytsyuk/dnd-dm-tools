export interface Source {
    shortName: string;
    name: string;
    group: {
        name: string;
        shortName: string;
    };
    homebrew?: boolean;
    pages?: string;
}

export function EmptySource(): Source {
    return {
        shortName: '',
        name: '',
        group: {
            name: '',
            shortName: ''
        }
    };
}
