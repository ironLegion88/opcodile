# fails: 5 and 7
.text
    li    $v0, 5
    syscall

    li    $v0, 5
    syscall
    addu  $a0, $v0, $v0

    li    $v0, 1
    syscall
